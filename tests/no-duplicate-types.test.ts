import type { Context, ESTree } from "@oxlint/plugins";
import { RuleTester } from "oxlint/plugins-dev";
import { describe, expect, it } from "vitest";

import { noDuplicateTypesRule } from "../src/rules/no-duplicate-types.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: { parserOptions: { lang: "ts" } },
});

function typeAlias(name: string): ESTree.TSTypeAliasDeclaration {
	return {
		type: "TSTypeAliasDeclaration",
		id: { type: "Identifier", name },
		typeAnnotation: {
			type: "TSTypeLiteral",
			members: [
				{ type: "TSPropertySignature", computed: false, key: { type: "Identifier", name: "id" }, optional: false, readonly: false, typeAnnotation: { typeAnnotation: { type: "TSStringKeyword" } } },
				{ type: "TSPropertySignature", computed: false, key: { type: "Identifier", name: "email" }, optional: false, readonly: false, typeAnnotation: { typeAnnotation: { type: "TSStringKeyword" } } },
			],
		},
	} as unknown as ESTree.TSTypeAliasDeclaration;
}

function stringUnion(start: number): ESTree.TSUnionType {
	return {
		type: "TSUnionType",
		start,
		types: ["native", "runtime"].map((value) => ({ type: "TSLiteralType", literal: { type: "Literal", value } })),
	} as unknown as ESTree.TSUnionType;
}

describe("no-duplicate-types LSP lifecycle", () => {
	it("does not compare a file's current declarations with its previous lint run", () => {
		const reports: unknown[] = [];
		const context = { filename: "/repo/user.ts", options: [], report: (report: unknown) => reports.push(report) } as unknown as Context;
		if (!("createOnce" in noDuplicateTypesRule)) throw new Error("Expected a createOnce rule");
		const visitor = noDuplicateTypesRule.createOnce(context);

		visitor.Program?.({} as ESTree.Program);
		visitor.TSTypeAliasDeclaration?.(typeAlias("User"));
		visitor.Program?.({} as ESTree.Program);
		visitor.TSTypeAliasDeclaration?.(typeAlias("User"));

		expect(reports).toEqual([]);
	});
	it("reports matching string unions across files", () => {
		const reports: unknown[] = [];
		const context = { filename: "/repo/source.ts", options: [], report: (report: unknown) => reports.push(report) };
		if (!("createOnce" in noDuplicateTypesRule)) throw new Error("Expected a createOnce rule");
		const visitor = noDuplicateTypesRule.createOnce(context as unknown as Context);
		const duplicate = stringUnion(10);

		visitor.Program?.({} as ESTree.Program);
		visitor.TSUnionType?.(stringUnion(0));
		context.filename = "/repo/timers.ts";
		visitor.Program?.({} as ESTree.Program);
		visitor.TSUnionType?.(duplicate);

		expect(reports).toEqual([{
			node: duplicate,
			messageId: "duplicate",
			data: {
				message: "This type is structurally identical to an existing declaration.",
				firstName: '"native" | "runtime"',
				firstFile: "/repo/source.ts",
			},
		}]);
	});
	it("discards string unions from a file's previous lint run", () => {
		const reports: unknown[] = [];
		const context = { filename: "/repo/source.ts", options: [], report: (report: unknown) => reports.push(report) } as unknown as Context;
		if (!("createOnce" in noDuplicateTypesRule)) throw new Error("Expected a createOnce rule");
		const visitor = noDuplicateTypesRule.createOnce(context);

		visitor.Program?.({} as ESTree.Program);
		visitor.TSUnionType?.(stringUnion(0));
		visitor.Program?.({} as ESTree.Program);
		visitor.TSUnionType?.(stringUnion(10));

		expect(reports).toEqual([]);
	});
});

ruleTester.run("no-duplicate-types", noDuplicateTypesRule, {
	valid: [
		"interface User { id: string; email: string }",
		"type User = { id: string; email: number }",
		"type First<T> = { value: T; tag: string }; type Second<U> = { value: U; tag: number };",
		"type Unsupported = { callback(): void }; type AlsoUnsupported = { callback(): void };",
		{
			name: "allows different string literal sets",
			code: `let first: "native" | "runtime"; let second: "native" | "custom";`,
		},
		{
			name: "ignores mixed, numeric, boolean, and reference unions",
			code: `
				type MixedA = "native" | 1; type MixedB = "native" | 1;
				type NumericA = 1 | 2; type NumericB = 2 | 1;
				type BooleanA = true | false; type BooleanB = false | true;
				type ReferenceA = Native | Runtime; type ReferenceB = Runtime | Native;
				type BroadA = "native" | string; type BroadB = string | "native";
				type NullableA = "native" | null; type NullableB = null | "native";
			`,
		},
		{
			name: "ignores unions with only one distinct string value",
			code: `type First = "native" | "native"; type Second = "native" | "native";`,
		},
		{
			name: "allows reuse of a named string union",
			code: `type Source = "native" | "runtime"; let first: Source; function use(source: Source): Source { return source; }`,
		},
		{
			name: "does not enable Zod enum detection by default",
			code: `import { z } from "zod"; type Source = "native" | "runtime"; const source = z.enum(["native", "runtime"]);`,
		},
		{
			name: "respects schema isolation for Zod enums",
			code: `import { z } from "zod"; type Source = "native" | "runtime"; const source = z.enum(["native", "runtime"]);`,
			options: [{ schemas: { libraries: ["zod"], matchTypes: false } }],
		},
		{
			name: "ignores unsupported Zod enum arguments and unrelated factories",
			code: `
				import { z } from "zod";
				type Source = "native" | "runtime";
				const values = ["native", "runtime"];
				z.enum(values);
				z.enum(["native", ...values]);
				z.enum(["native", , "runtime"]);
				z.enum(["native", 1]);
				z.enum(["native", "native"]);
				z.enum({ Native: "native", Runtime: "runtime" });
				other.enum(["native", "runtime"]);
			`,
			options: [{ schemas: { libraries: ["zod"] } }],
		},
		{
			name: "does not confuse delimited string values with extra union members",
			code: `type First = "a,b" | "c"; type Second = "a" | "b,c";`,
		},
		{
			name: "ignores top-level intersection aliases",
			code: `
				type TriggerDoc = GitHubTriggerDocFields & {
					schemaVersion: number;
					revision: number;
					orgId: ObjectId;
					factoryId: ObjectId;
					createdBy: ObjectId;
					createdAt: Date;
					updatedAt: Date;
					updatedBy: ObjectId;
					admissionVersion?: number;
				};
				type RenamedTriggerDoc = GitHubTriggerDocFields & {
					schemaVersion: number;
					revision: number;
					orgId: ObjectId;
					factoryId: ObjectId;
					createdBy: ObjectId;
					createdAt: Date;
					updatedAt: Date;
					updatedBy: ObjectId;
					admissionVersion?: number;
				};
			`,
		},
		{
			name: "ignores top-level utility type aliases",
			code: `
				export type GitHubTrigger = Extract<Trigger, { provider: 'github' }>;
				export type RenamedGitHubTrigger = Extract<Trigger, { provider: 'github' }>;
			`,
		},
		{
			name: "can limit comparison to schemas",
			code: `
				import { z } from "zod";
				interface User { id: string; email: string }
				const AccountSchema = z.object({ email: z.string(), id: z.string() });
			`,
			options: [{ schemas: { libraries: ["zod"], matchTypes: false } }],
		},
		{
			name: "allows intentional Drizzle table projections",
			code: `
				import { sqliteTable, text } from "drizzle-orm/sqlite-core";
				const users = sqliteTable("users", {
					id: text("id").primaryKey(),
					name: text("name").notNull(),
					accessToken: text("access_token"),
				});
				type PublicUser = { id: string; name: string };
			`,
			options: [{ drizzle: { models: ["select", "insert"] } }],
		},
		{
			name: "allows narrowed Drizzle DTOs with $type, blob, and real columns",
			code: `
				import { blob, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const files = sqliteTable("files", {
					id: text("id").primaryKey(),
					payload: blob("payload").$type<Uint8Array>().notNull(),
					score: real("score"),
				});
				type PublicFile = { id: string; score: number | null };
			`,
			options: [{ drizzle: { models: ["select", "insert"] } }],
		},
		{
			name: "allows public DTOs that omit persisted secret fields",
			code: `
				import { sqliteTable, text } from "drizzle-orm/sqlite-core";
				const users = sqliteTable("users", {
					id: text("id").primaryKey({ autoIncrement: true }),
					name: text("name").notNull(),
					secret: text("secret").notNull(),
				});
				type PublicUser = { id: string; name: string };
			`,
			options: [{ drizzle: { models: ["select"] } }],
		},
		{
			name: "skips tables with unsupported column chains",
			code: `
				import { sqliteTable, text } from "drizzle-orm/sqlite-core";
				const users = sqliteTable("users", {
					id: text("id").primaryKey(),
					tags: text("tags").array(),
				});
				type User = { id: string; tags: string[] | null };
			`,
			options: [{ drizzle: { models: ["select"] } }],
		},
		{
			name: "allows compile-time Drizzle contract checks",
			code: `
				import type { LocalModel } from "@stitch/shared/models/types";
				import type { localModels } from "@/db/schema/providers.js";
				type DbLocalModel = typeof localModels.$inferSelect;
				const contractCheck: LocalModel = {} as DbLocalModel;
			`,
			options: [{ drizzle: { models: ["select", "insert"] } }],
		},
		{
			name: "allows nullable shared contracts",
			code: `
				type Message = { usage: Usage | null };
				const message: Message = { usage: null };
			`,
			options: [{ drizzle: { models: ["select", "insert"] } }],
		},
	],
	invalid: [
		{
			name: "normalizes declaration kind, name, and property order",
			code: "interface User { id: string; email: string } type Account = { email: string; id: string }",
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "normalizes nested properties and union member order",
			code: "type One = { state: 'open' | 'closed'; nested: { id: number; active?: boolean } }; type Two = { nested: { active?: boolean; id: number }; state: 'closed' | 'open' };",
			errors: [{ messageId: "duplicate" }, { messageId: "duplicate" }],
		},
		{
			name: "compares string unions in inline variable object arrays with callback fields",
			code: `
				type Source = "native" | "runtime";
				const timers: {
					at: number;
					callback: () => void;
					cleared: boolean;
					source: "native" | "runtime";
				}[] = [];
			`,
			errors: [{ messageId: "duplicate", type: "TSUnionType" }],
		},
		{
			name: "compares string unions on variables and function parameters and returns",
			code: `
				let source: "native" | "runtime";
				function use(source: "runtime" | "native"): "native" | "runtime" { return source; }
			`,
			errors: [{ messageId: "duplicate", type: "TSUnionType" }, { messageId: "duplicate", type: "TSUnionType" }],
		},
		{
			name: "normalizes string union order, quotes, and repeated members",
			filename: "/repo/sources.ts",
			code: `type Source = 'native' | 'runtime'; type Other = "runtime" | "native" | "runtime";`,
			errors: [{ message: 'This type is structurally identical to an existing declaration. First seen as "native" | "runtime" in /repo/sources.ts.', type: "TSUnionType" }],
		},
		{
			name: "compares string unions inside different function scopes",
			code: `
				function first() { let source: "native" | "runtime"; }
				function second() { let source: "runtime" | "native"; }
			`,
			errors: [{ messageId: "duplicate", type: "TSUnionType" }],
		},
		...[
			`interface Timer { source: "runtime" | "native" }`,
			`class Timer { source!: "runtime" | "native"; }`,
			`type Callback = (source: "runtime" | "native") => void;`,
			`const use = (source: "runtime" | "native") => source;`,
			`type Sources = Array<"runtime" | "native">;`,
			`type Sources = ["runtime" | "native", number];`,
			`const source = "native" as "runtime" | "native";`,
			`const source = "native" satisfies "runtime" | "native";`,
			`type Sources = ("runtime" | "native")[];`,
		].map((code) => ({
			name: `compares string unions in ${code}`,
			code: `type Source = "native" | "runtime"; ${code}`,
			errors: [{ messageId: "duplicate" as const, type: "TSUnionType" }],
		})),
		...[
			`import { z } from "zod";`,
			`import { z as schema } from "zod";`,
			`import * as schema from "zod";`,
			`import schema from "zod";`,
		].map((importCode) => ({
			name: `matches Zod enums with string unions using ${importCode}`,
			code: `${importCode} type Source = "native" | "runtime"; const source = ${importCode.includes("schema") ? "schema" : "z"}.enum(["runtime", "native", "runtime"]);`,
			options: [{ schemas: { libraries: ["zod"] } }],
			errors: [{ messageId: "duplicate" as const, type: "CallExpression" }],
		})),
		{
			name: "matches a string union declared after a Zod enum",
			code: `import { z } from "zod"; const source = z.enum(["native", "runtime"]); type Source = "runtime" | "native";`,
			options: [{ schemas: { libraries: ["zod"] } }],
			errors: [{ messageId: "duplicate", type: "TSUnionType" }],
		},
		{
			name: "matches a Zod enum nested in an object and chained with optional",
			code: `import { z } from "zod"; type Source = "native" | "runtime"; const timer = z.object({ source: z.enum(["runtime", "native"]).optional() });`,
			options: [{ schemas: { libraries: ["zod"] } }],
			errors: [{ messageId: "duplicate", type: "CallExpression" }],
		},
		{
			name: "compares Zod enums with each other when isolated from TypeScript",
			code: `import { z } from "zod"; const first = z.enum(["native", "runtime"]); const second = z.enum(["runtime", "native"]);`,
			options: [{ schemas: { libraries: ["zod"], matchTypes: false } }],
			errors: [{ messageId: "duplicate", type: "CallExpression" }],
		},
		{
			name: "normalizes declared generic parameter names",
			code: "type Box<T> = { value: T; values: T[] }; interface Container<U> { values: U[]; value: U }",
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "uses a custom message",
			filename: "/repo/test.ts",
			code: "type First = { id: string; email: string }; type Second = { email: string; id: string };",
			options: [{ message: "Use the shared domain contract." }],
			errors: [{ message: "Use the shared domain contract. First seen as First in /repo/test.ts." }],
		},
		{
			name: "compares inferred Zod object schemas with TypeScript declarations",
			code: `
				import { z } from "zod";
				const UserSchema = z.object({ id: z.string().uuid(), email: z.string().email().optional() });
				interface Account { email?: string; id: string }
			`,
			options: [{ schemas: { libraries: ["zod"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares exact Zod schemas with TypeScript declarations",
			code: `
				import { z } from "zod";
				const userSchema = z.object({ id: z.string(), name: z.string() });
				type User = { id: string; name: string };
			`,
			options: [{ schemas: { libraries: ["zod"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares Zod schemas with aliased namespace imports",
			code: `
				import * as schema from "zod";
				const UserSchema = schema.object({ id: schema.string(), tags: schema.array(schema.string()) });
				const AccountSchema = schema.object({ tags: schema.string().array(), id: schema.string() });
			`,
			options: [{ schemas: { libraries: ["zod"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares inferred Valibot object schemas with TypeScript declarations",
			code: `
				import { object, string, number, optional } from "valibot";
				const UserSchema = object({ id: string(), age: optional(number()) });
				interface Account { age?: number; id: string }
			`,
			options: [{ schemas: { libraries: ["valibot"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares inferred ArkType object schemas with TypeScript declarations",
			code: `
				import { type } from "arktype";
				const UserSchema = type({ id: "string", "age?": "number" });
				interface Account { age?: number; id: string }
			`,
			options: [{ schemas: { libraries: ["arktype"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares Drizzle select models with TypeScript declarations",
			code: `
				import { pgTable, text, integer } from "drizzle-orm/pg-core";
				const users = pgTable("users", { id: text("id").notNull(), age: integer("age") });
				interface User { age: number | null; id: string }
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "infers optional Drizzle insert columns",
			code: `
				import { pgTable, serial, text, integer } from "drizzle-orm/pg-core";
				const users = pgTable("users", { id: serial("id").primaryKey(), name: text("name").notNull(), age: integer("age") });
				interface NewUser { age?: number | null; id?: number; name: string }
			`,
			options: [{ drizzle: { models: ["insert"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares exact SQLite Drizzle select models with TypeScript declarations",
			code: `
				import { sqliteTable, text } from "drizzle-orm/sqlite-core";
				const users = sqliteTable("users", {
					id: text("id").primaryKey(),
					name: text("name").notNull(),
				});
				type User = { id: string; name: string };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares exact SQLite Drizzle insert models with TypeScript declarations",
			code: `
				import { sqliteTable, text } from "drizzle-orm/sqlite-core";
				const users = sqliteTable("users", {
					id: text("id").primaryKey(),
					name: text("name").notNull(),
				});
				type NewUser = { id: string; name: string };
			`,
			options: [{ drizzle: { models: ["insert"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares manual Drizzle row mirrors with $type, blob, and real columns",
			code: `
				import { blob, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const files = sqliteTable("files", {
					id: text("id").primaryKey(),
					payload: blob("payload").$type<Uint8Array>().notNull(),
					score: real("score"),
				});
				type FileRow = { id: string; payload: Uint8Array; score: number | null };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares Drizzle select aliases with table models",
			code: `
				import { blob, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const files = sqliteTable("files", {
					id: text("id").primaryKey(),
					payload: blob("payload").$type<Uint8Array>().notNull(),
					score: real("score"),
				});
				type FileRow = typeof files.$inferSelect;
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares Drizzle insert aliases with table models",
			code: `
				import { blob, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const files = sqliteTable("files", {
					id: text("id").primaryKey(),
					payload: blob("payload").$type<Uint8Array>().notNull(),
					score: real("score"),
				});
				type NewFile = typeof files.$inferInsert;
			`,
			options: [{ drizzle: { models: ["insert"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares $type generic overrides with manual row mirrors",
			code: `
				import { sqliteTable, text } from "drizzle-orm/sqlite-core";
				type PrefixedString<T> = string & { prefix: T };
				const users = sqliteTable("users", {
					id: text("id").$type<PrefixedString<"id">>().primaryKey({ autoIncrement: true }),
					name: text("name").notNull(),
				});
				type UserRow = { id: PrefixedString<"id">; name: string };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares blob $type array overrides with manual row mirrors",
			code: `
				import { blob, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const files = sqliteTable("files", {
					id: text("id").primaryKey(),
					attachments: blob("attachments").$type<Foo[]>().notNull(),
				});
				type FileRow = { attachments: Foo[]; id: string };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares real columns with number row fields",
			code: `
				import { real, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const readings = sqliteTable("readings", {
					id: text("id").primaryKey(),
					value: real("value").notNull(),
				});
				type Reading = { id: string; value: number };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares SQLite boolean-mode integer columns with boolean row fields",
			code: `
				import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const settings = sqliteTable("settings", {
					id: text("id").primaryKey(),
					enabled: integer("enabled", { mode: "boolean" }).notNull(),
				});
				type Setting = { enabled: boolean; id: string };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares SQLite number-mode integer columns with shared row fields",
			code: `
				import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
				const todos = sqliteTable("todos", {
					id: text("id").primaryKey(),
					position: integer("position", { mode: "number" }).notNull(),
					updatedAt: integer("updated_at", { mode: "number" }),
				});
				type SessionTodo = { id: string; position: number; updatedAt: number | null };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
		{
			name: "compares schema-qualified Postgres table models with manual row mirrors",
			code: `
				import { pgSchema, text } from "drizzle-orm/pg-core";
				const auth = pgSchema("auth");
				const users = auth.table("users", {
					id: text("id").primaryKey(),
					name: text("name").notNull(),
				});
				type User = { id: string; name: string };
			`,
			options: [{ drizzle: { models: ["select"] } }],
			errors: [{ messageId: "duplicate" }],
		},
	],
});
