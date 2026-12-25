import { env as privateEnv } from "$env/dynamic/private";
import { fetchAccountUsage } from "$lib/server/usage";
import { json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ platform, fetch }) => {
	const accountId =
		(typeof platform?.env?.CF_ACCOUNT_ID === "string" && platform.env.CF_ACCOUNT_ID) ||
		privateEnv.CF_ACCOUNT_ID ||
		"";
	const apiToken =
		(typeof platform?.env?.CF_API_TOKEN === "string" && platform.env.CF_API_TOKEN) ||
		privateEnv.CF_API_TOKEN ||
		"";

	if (!accountId || !apiToken) return json({ configured: false });

	try {
		const report = await fetchAccountUsage(accountId, apiToken, fetch);
		return json(report, { headers: { "Cache-Control": "private, max-age=60" } });
	} catch (err) {
		const message = err instanceof Error ? err.message : "Failed to fetch usage";
		return json({ configured: true, error: message }, { status: 502 });
	}
};
