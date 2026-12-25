export const FREE_LIMITS = {
	d1: {
		rowsReadPerDay: 5_000_000,
		rowsWrittenPerDay: 100_000,
		storageBytes: 5 * 1_000_000_000,
	},
	r2: {
		storageBytes: 10 * 1_000_000_000, // 10 GB-month/mo free; compared against monthly peak sum as a conservative upper bound
		classAPerMonth: 1_000_000,
		classBPerMonth: 10_000_000,
	},
} as const;

export type R2OpClass = "classA" | "classB" | "free";

// shortcut: prefix-based R2 action classification covers standard S3/R2 ops; update if Cloudflare adds non-Get/Head Class B actions.
export function classifyR2Action(actionType: string): R2OpClass {
	if (actionType.startsWith("Delete") || actionType.startsWith("Abort")) return "free";
	if (
		actionType.startsWith("Get") ||
		actionType.startsWith("Head") ||
		actionType.endsWith("UsageSummary")
	) {
		return "classB";
	}
	return "classA";
}

export interface GraphQLAccountData {
	d1AnalyticsAdaptiveGroups?: Array<{
		sum: { rowsRead?: number; rowsWritten?: number };
	}>;
	d1StorageAdaptiveGroups?: Array<{
		dimensions: { databaseId: string; date: string };
		max: { databaseSizeBytes?: number };
	}>;
	r2StorageAdaptiveGroups?: Array<{
		dimensions: { bucketName: string };
		max: { payloadSize?: number; metadataSize?: number };
	}>;
	r2OperationsAdaptiveGroups?: Array<{
		dimensions: { actionType: string };
		sum: { requests?: number };
	}>;
}

export interface AccountUsageReport {
	configured: true;
	period: { utcDate: string; utcMonth: string };
	limits: typeof FREE_LIMITS;
	d1: { rowsRead: number; rowsWritten: number; storageBytes: number };
	r2: { peakStorageBytes: number; classA: number; classB: number };
}

export function aggregateAccountUsage(
	data: GraphQLAccountData,
	now: Date = new Date(),
): AccountUsageReport {
	let rowsRead = 0;
	let rowsWritten = 0;
	for (const row of data.d1AnalyticsAdaptiveGroups ?? []) {
		rowsRead += row.sum?.rowsRead ?? 0;
		rowsWritten += row.sum?.rowsWritten ?? 0;
	}

	const d1Latest = new Map<string, { date: string; bytes: number }>();
	for (const row of data.d1StorageAdaptiveGroups ?? []) {
		const { databaseId: id, date } = row.dimensions ?? {};
		if (!id || !date) continue;
		const prev = d1Latest.get(id);
		if (!prev || date > prev.date) {
			d1Latest.set(id, { date, bytes: row.max?.databaseSizeBytes ?? 0 });
		}
	}
	let storageBytes = 0;
	for (const entry of d1Latest.values()) storageBytes += entry.bytes;

	// Sum each bucket's monthly peak bytes so buckets without a same-day sample are never undercounted.
	let peakStorageBytes = 0;
	for (const row of data.r2StorageAdaptiveGroups ?? []) {
		peakStorageBytes += (row.max?.payloadSize ?? 0) + (row.max?.metadataSize ?? 0);
	}

	let classA = 0;
	let classB = 0;
	for (const row of data.r2OperationsAdaptiveGroups ?? []) {
		const reqs = row.sum?.requests ?? 0;
		if (!row.dimensions?.actionType || reqs <= 0) continue;
		const kind = classifyR2Action(row.dimensions.actionType);
		if (kind === "classA") classA += reqs;
		else if (kind === "classB") classB += reqs;
	}

	return {
		configured: true,
		period: {
			utcDate: now.toISOString().slice(0, 10),
			utcMonth: now.toISOString().slice(0, 7),
		},
		limits: FREE_LIMITS,
		d1: { rowsRead, rowsWritten, storageBytes },
		r2: { peakStorageBytes, classA, classB },
	};
}

const USAGE_QUERY = `
	query AccountUsage($accountTag: string!, $today: Date!, $recentStart: Date!, $monthStart: Time!, $now: Time!) {
		viewer {
			accounts(filter: { accountTag: $accountTag }) {
				d1AnalyticsAdaptiveGroups(limit: 1000, filter: { date: $today }) {
					sum { rowsRead rowsWritten }
				}
				d1StorageAdaptiveGroups(limit: 1000, filter: { date_geq: $recentStart, date_leq: $today }) {
					max { databaseSizeBytes }
					dimensions { databaseId date }
				}
				r2StorageAdaptiveGroups(limit: 1000, filter: { datetime_geq: $monthStart, datetime_leq: $now }) {
					max { payloadSize metadataSize }
					dimensions { bucketName }
				}
				r2OperationsAdaptiveGroups(limit: 1000, filter: { datetime_geq: $monthStart, datetime_leq: $now }) {
					sum { requests }
					dimensions { actionType }
				}
			}
		}
	}
`;

export async function fetchAccountUsage(
	accountId: string,
	apiToken: string,
	fetchFn: typeof fetch = fetch,
	now: Date = new Date(),
): Promise<AccountUsageReport> {
	const today = now.toISOString().slice(0, 10);
	const recentStart = new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
	const monthStart = `${now.toISOString().slice(0, 7)}-01T00:00:00Z`;

	const res = await fetchFn("https://api.cloudflare.com/client/v4/graphql", {
		method: "POST",
		headers: {
			Authorization: `Bearer ${apiToken}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			query: USAGE_QUERY,
			variables: {
				accountTag: accountId,
				today,
				recentStart,
				monthStart,
				now: now.toISOString(),
			},
		}),
	});

	if (!res.ok) throw new Error(`Cloudflare GraphQL HTTP ${res.status}`);

	const payload = (await res.json()) as {
		data?: { viewer?: { accounts?: GraphQLAccountData[] } };
		errors?: Array<{ message: string }>;
	};
	if (payload.errors?.length) throw new Error(payload.errors.map((e) => e.message).join("; "));

	const account = payload.data?.viewer?.accounts?.[0];
	if (!account) throw new Error("No account data returned; check CF_ACCOUNT_ID and token scope.");

	return aggregateAccountUsage(account, now);
}
