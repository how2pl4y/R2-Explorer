import { cloudflareAccess } from "@hono/cloudflare-access";
import {
	type OpenAPIObjectConfigV31,
	extendZodWithOpenApi,
	fromHono,
} from "chanfana";
import { type ExecutionContext, Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { cors } from "hono/cors";
import { z } from "zod";
import { AuthError, create1017Key } from "../vendor/1017k/1017k.js";
import { readOnlyMiddleware } from "./foundation/middlewares/readonly";
import {
	canAccessBucket,
	permissionsForGroup,
	withPermissions,
} from "./foundation/permissions";
import { settings } from "./foundation/settings";
import { CopyObject } from "./modules/buckets/copyObject";
import { CreateFolder } from "./modules/buckets/createFolder";
import { CreateShareLink } from "./modules/buckets/createShareLink";
import { DeleteObject } from "./modules/buckets/deleteObject";
import { DeleteShareLink } from "./modules/buckets/deleteShareLink";
import { GetObject } from "./modules/buckets/getObject";
import { GetShareLink } from "./modules/buckets/getShareLink";
import { HeadObject } from "./modules/buckets/headObject";
import { ListObjects } from "./modules/buckets/listObjects";
import { ListShares } from "./modules/buckets/listShares";
import { MoveObject } from "./modules/buckets/moveObject";
import { CompleteUpload } from "./modules/buckets/multipart/completeUpload";
import { CreateUpload } from "./modules/buckets/multipart/createUpload";
import { PartUpload } from "./modules/buckets/multipart/partUpload";
import { PutMetadata } from "./modules/buckets/putMetadata";
import { PutObject } from "./modules/buckets/putObject";
import { dashboardIndex, dashboardRedirect } from "./modules/dashboard";
import { receiveEmail } from "./modules/emails/receiveEmail";
import { SendEmail } from "./modules/emails/sendEmail";
import { GetInfo } from "./modules/server/getInfo";
import type {
	AppContext,
	AppEnv,
	AppVariables,
	BasicAuthType,
	R2ExplorerConfig,
} from "./types";

export function R2Explorer(config?: R2ExplorerConfig) {
	extendZodWithOpenApi(z);
	config = config || {};
	if (config.readonly !== false) config.readonly = true;

	const openapiSchema: OpenAPIObjectConfigV31 = {
		openapi: "3.1.0",
		info: {
			title: "R2 Explorer API",
			version: settings.version,
		},
	};

	if (!config.auth1017k && config.basicAuth) {
		openapiSchema["security"] = [
			{
				basicAuth: [],
			},
		];
	}

	const app = new Hono<{ Bindings: AppEnv; Variables: AppVariables }>();
	app.use("*", async (c, next) => {
		c.set("config", config);
		await next();
	});

	if (config.auth1017k) {
		app.use("*", async (c, next) => {
			const request = c.req.raw;
			const path = new URL(request.url).pathname;
			// Public share links retain their existing password and expiry checks.
			if (
				/^\/share\/[^/]+$/.test(path) &&
				["GET", "HEAD"].includes(request.method)
			) {
				return next();
			}

			let key: ReturnType<typeof create1017Key>;
			try {
				key = create1017Key(
					c.env as unknown as Parameters<typeof create1017Key>[0],
				);
			} catch {
				return c.json({ error: "Authentication unavailable" }, 503, {
					"Cache-Control": "no-store",
				});
			}
			const auth = await key.handle(request);
			if (auth) return auth;
			if (path === "/signed-out" && request.method === "GET") {
				return c.html(
					'<!doctype html><html lang="en"><meta charset="utf-8"><title>R2-Explorer</title><h1>Signed out</h1><a href="/auth/login">Sign in with 1017K</a></html>',
					200,
					{ "Cache-Control": "no-store" },
				);
			}
			const isApi = path === "/api" || path.startsWith("/api/");
			const guard = await key.requireUser(request, {
				mode: isApi ? "api" : "page",
			});
			if (!guard.ok) return guard.response;
			const permissions = permissionsForGroup(guard.user.role);
			if (!permissions.includes("files.read")) {
				return key.errorResponse(new AuthError("forbidden"));
			}
			if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
				if (!(await key.verifyCsrf(request))) {
					return key.errorResponse(new AuthError("forbidden"));
				}
			}
			if (!isApi && ["GET", "HEAD"].includes(request.method)) {
				// Old dashboard bookmarks should open the renamed bucket. Never redirect writes.
				if (
					/^\/(?:storage\/0xyr|0xyr\/(?:files|email))(?:\/|$)/.test(path) &&
					!Object.hasOwn(c.env, "0xyr") &&
					Object.hasOwn(c.env, "public")
				) {
					const url = new URL(request.url);
					url.pathname = path.replace("0xyr", "public");
					return c.redirect(url.toString(), 302);
				}
				const response = await c.env.ASSETS.fetch(request);
				const headers = new Headers(response.headers);
				headers.set("Cache-Control", "private, no-store");
				return new Response(response.body, {
					status: response.status,
					headers,
				});
			}
			c.set("authentication_type", "1017k");
			c.set("authentication_username", guard.user.username);
			c.set("authentication_role", guard.user.role);
			c.set("authentication_permissions", permissions);
			await next();
			c.header("Cache-Control", "private, no-store");
		});
	}

	if (config.auth1017k) {
		app.use("/api/buckets/:bucket/*", async (c, next) => {
			const name = c.req.param("bucket");
			if (!canAccessBucket(c, name))
				return c.json({ ok: false, error: { code: "forbidden" } }, 403);
			if (
				!Object.hasOwn(c.env, name) ||
				c.env[name]?.constructor.name !== "R2Bucket"
			)
				return c.json({ ok: false, error: { code: "bucket_not_found" } }, 404);
			await next();
		});
	}

	const openapi = fromHono(app, {
		schema: openapiSchema,
		raiseUnknownParameters: true,
		generateOperationIds: false,
	});

	if (config.cors === true) {
		app.use("/api/*", cors());
	}

	if (config.readonly === true) {
		app.use("/api/*", readOnlyMiddleware);
	}

	if (!config.auth1017k && config.cfAccessTeamName) {
		app.use("/api/*", cloudflareAccess(config.cfAccessTeamName));
		app.use("/api/*", async (c, next) => {
			c.set("authentication_type", "cloudflare-access");
			c.set("authentication_username", c.get("accessPayload").email);
			await next();
		});
	}

	if (!config.auth1017k && config.basicAuth) {
		openapi.registry.registerComponent("securitySchemes", "basicAuth", {
			type: "http",
			scheme: "basic",
		});
		app.use(
			"/api/*",
			basicAuth({
				invalidUserMessage: "Authentication error: Basic Auth required",
				verifyUser: (username, password, c: AppContext) => {
					const users = (
						Array.isArray(c.get("config").basicAuth)
							? c.get("config").basicAuth
							: [c.get("config").basicAuth]
					) as BasicAuthType[];

					for (const user of users) {
						if (user.username === username && user.password === password) {
							c.set("authentication_type", "basic-auth");
							c.set("authentication_username", username);
							return true;
						}
					}

					return false;
				},
			}),
		);
	}

	openapi.get("/api/server/config", GetInfo);

	openapi.get("/api/buckets/:bucket", ListObjects);
	openapi.post(
		"/api/buckets/:bucket/move",
		withPermissions(MoveObject, "files.write", "files.delete"),
	);
	openapi.post(
		"/api/buckets/:bucket/copy",
		withPermissions(CopyObject, "files.write"),
	);
	openapi.post(
		"/api/buckets/:bucket/folder",
		withPermissions(CreateFolder, "files.write"),
	);
	openapi.post(
		"/api/buckets/:bucket/upload",
		withPermissions(PutObject, "files.write"),
	);
	openapi.post(
		"/api/buckets/:bucket/multipart/create",
		withPermissions(CreateUpload, "files.write"),
	);
	openapi.post(
		"/api/buckets/:bucket/multipart/upload",
		withPermissions(PartUpload, "files.write"),
	);
	openapi.post(
		"/api/buckets/:bucket/multipart/complete",
		withPermissions(CompleteUpload, "files.write"),
	);
	openapi.post(
		"/api/buckets/:bucket/delete",
		withPermissions(DeleteObject, "files.delete"),
	);
	openapi.on("head", "/api/buckets/:bucket/:key", HeadObject);
	openapi.get("/api/buckets/:bucket/:key/head", HeadObject); // There are some issues with calling the head method

	// Share link routes
	openapi.post(
		"/api/buckets/:bucket/:key/share",
		withPermissions(CreateShareLink, "files.share"),
	);
	openapi.get(
		"/api/buckets/:bucket/shares",
		withPermissions(ListShares, "shares.manage"),
	);
	openapi.delete(
		"/api/buckets/:bucket/share/:shareId",
		withPermissions(DeleteShareLink, "shares.manage"),
	);

	// These object routes should be defined last
	openapi.get("/api/buckets/:bucket/:key", GetObject);
	openapi.post(
		"/api/buckets/:bucket/:key",
		withPermissions(PutMetadata, "files.metadata"),
	);

	openapi.post("/api/emails/send", withPermissions(SendEmail, "files.write"));

	// Public share access (no authentication required)
	openapi.get("/share/:shareId", GetShareLink);

	openapi.get("/", dashboardIndex);
	openapi.get("*", dashboardRedirect);

	app.all("*", () =>
		Response.json({ msg: "404, not found!" }, { status: 404 }),
	);

	return {
		// TODO: improve event type
		async email(
			event: { raw: unknown; rawSize: unknown },
			env: AppEnv,
			context: ExecutionContext,
		) {
			await receiveEmail(event, env, context, config);
		},
		async fetch(request: Request, env: unknown, context: ExecutionContext) {
			return app.fetch(request, env as AppEnv, context);
		},
	};
}
