<script lang="ts">
	import type { AccountUsageReport } from "$lib/server/usage";
	import { onMount } from "svelte";
	import { t } from "svelte-i18n";

	type UsageRes = AccountUsageReport | { configured: false } | { configured: true; error: string };
	interface Metric {
		key: string;
		label: string;
		used: number;
		limit: number;
		bytes?: boolean;
	}

	let loading = true;
	let data: UsageRes | null = null;
	let error = "";

	async function load() {
		loading = true;
		error = "";
		try {
			data = (await fetch("/api/usage").then((r) => r.json())) as UsageRes;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	onMount(load);

	const pct = (u: number, l: number) => (l > 0 ? (u / l) * 100 : 0);
	const tone = (p: number) => (p >= 100 ? "error" : p >= 80 ? "warning" : "success");
	const badgeCls = { error: "badge-error", warning: "badge-warning", success: "badge-success" };
	const barCls = {
		error: "progress-error",
		warning: "progress-warning",
		success: "progress-success",
	};
	const fmtNum = (n: number) => new Intl.NumberFormat().format(Math.round(n));
	const fmtBytes = (b: number) => {
		if (b <= 0) return "0 B";
		const units = ["B", "KB", "MB", "GB", "TB"];
		let i = 0;
		let v = b;
		while (v >= 1000 && i < units.length - 1) {
			v /= 1000;
			i++;
		}
		return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
	};
	const fmt = (m: Metric, v: number) => (m.bytes ? fmtBytes(v) : fmtNum(v));

	$: report = data && data.configured && !("error" in data) ? data : null;
	$: sections = report
		? [
				{
					key: "d1",
					title: $t("usage.d1-title"),
					period: `${report.period.utcDate} UTC`,
					note: $t("usage.d1-note"),
					metrics: [
						{ key: "rr", label: $t("usage.d1-read"), used: report.d1.rowsRead, limit: report.limits.d1.rowsReadPerDay },
						{ key: "rw", label: $t("usage.d1-write"), used: report.d1.rowsWritten, limit: report.limits.d1.rowsWrittenPerDay },
						{ key: "ds", label: $t("usage.storage"), used: report.d1.storageBytes, limit: report.limits.d1.storageBytes, bytes: true },
					],
				},
				{
					key: "r2",
					title: $t("usage.r2-title"),
					period: `${report.period.utcMonth} UTC`,
					note: $t("usage.r2-note"),
					metrics: [
						{ key: "rs", label: $t("usage.r2-storage"), used: report.r2.peakStorageBytes, limit: report.limits.r2.storageBytes, bytes: true },
						{ key: "ca", label: $t("usage.r2-class-a"), used: report.r2.classA, limit: report.limits.r2.classAPerMonth },
						{ key: "cb", label: $t("usage.r2-class-b"), used: report.r2.classB, limit: report.limits.r2.classBPerMonth },
					],
				},
			]
		: [];
	$: maxPct = sections.reduce(
		(max, s) => Math.max(max, ...s.metrics.map((m) => pct(m.used, m.limit))),
		0,
	);
</script>

<div class="card bg-base-200/70 w-full shadow-sm">
	<div class="card-body gap-3 p-4">
		<div class="flex items-center justify-between gap-2">
			<div class="flex items-center gap-2">
				<h2 class="card-title text-base">{$t("usage.title")}</h2>
				{#if report}
					<span class="badge badge-sm {badgeCls[tone(maxPct)]}">
						{$t(`usage.status-${tone(maxPct)}`)}
					</span>
				{/if}
			</div>
			<button class="btn btn-ghost btn-xs" on:click={load} disabled={loading}>
				{loading ? "..." : $t("usage.refresh")}
			</button>
		</div>

		{#if error || (data && "error" in data)}
			<div class="alert alert-error py-2 text-xs">
				<span>{error || (data && "error" in data ? data.error : "")}</span>
			</div>
		{:else if data && !data.configured}
			<p class="text-xs opacity-75">
				{$t("usage.not-configured")}
				<code class="ml-1">CF_ACCOUNT_ID</code> + <code>CF_API_TOKEN</code> (Account Analytics: Read)
			</p>
		{:else if report}
			<div class="grid grid-cols-1 gap-3 md:grid-cols-2">
				{#each sections as sec (sec.key)}
					<div class="bg-base-100 rounded-box flex flex-col gap-2.5 p-3.5">
						<div class="flex items-center justify-between">
							<h3 class="text-sm font-semibold">{sec.title}</h3>
							<span class="badge badge-outline badge-xs">{sec.period}</span>
						</div>
						{#each sec.metrics as m (m.key)}
							{@const p = pct(m.used, m.limit)}
							<div>
								<div class="flex justify-between text-xs">
									<span>{m.label}</span>
									<span class="font-mono">
										{fmt(m, m.used)} / {fmt(m, m.limit)} ({p.toFixed(1)}%)
									</span>
								</div>
								<progress
									class="progress {barCls[tone(p)]} mt-1 w-full"
									value={Math.min(m.used, m.limit)}
									max={m.limit}
								></progress>
							</div>
						{/each}
						<p class="text-[11px] opacity-60">{sec.note}</p>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</div>
