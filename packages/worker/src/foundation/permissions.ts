import type { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import type { AppContext } from "../types";

export type Permission =
	| "files.read"
	| "files.write"
	| "files.delete"
	| "files.metadata"
	| "files.share"
	| "shares.manage";

const userPermissions: Permission[] = [
	"files.read",
	"files.write",
	"files.delete",
	"files.metadata",
	"files.share",
];

// Standard 1017K groups are the source of application authorization.
// The center's optional detailed permissions do not affect these groups.
export function permissionsForGroup(role: string): Permission[] {
	switch (role) {
		case "admin":
			return [...userPermissions, "shares.manage"];
		case "user":
			return [...userPermissions];
		default:
			return [];
	}
}

export function canAccessBucket(c: AppContext, name: string) {
	const role = c.get("authentication_role");
	return (
		!c.get("config").auth1017k ||
		role === "admin" ||
		(role === "user" && name === "public")
	);
}

export function withPermissions(
	Endpoint: typeof OpenAPIRoute,
	...permissions: Permission[]
): typeof OpenAPIRoute {
	return class extends Endpoint {
		async execute(...args: Parameters<OpenAPIRoute["execute"]>) {
			const c = args[0] as AppContext;
			if (c.get("config").auth1017k) {
				const granted = c.get("authentication_permissions") ?? [];
				if (!permissions.every((permission) => granted.includes(permission))) {
					return c.json({ ok: false, error: { code: "forbidden" } }, 403);
				}
			}
			return super.execute(...args);
		}
	};
}

export function isShareMetadata(key: string) {
	return (
		key === ".r2-explorer/sharable-links" ||
		key.startsWith(".r2-explorer/sharable-links/")
	);
}

export function protectShareMetadata(c: AppContext, ...keys: string[]) {
	if (c.get("config").auth1017k && keys.some(isShareMetadata)) {
		throw new HTTPException(403, { message: "Share metadata is protected" });
	}
}
