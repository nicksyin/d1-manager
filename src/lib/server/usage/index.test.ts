import { describe, expect, it } from "vitest";
import { aggregateAccountUsage, classifyR2Action } from "./index";

describe("usage aggregation", () => {
	it("classifies R2 actions into Class A, Class B, and free", () => {
		expect(classifyR2Action("PutObject")).toBe("classA");
		expect(classifyR2Action("ListBuckets")).toBe("classA");
		expect(classifyR2Action("GetObject")).toBe("classB");
		expect(classifyR2Action("HeadBucket")).toBe("classB");
		expect(classifyR2Action("ReportUsageSummary")).toBe("classB");
		expect(classifyR2Action("DeleteObject")).toBe("free");
		expect(classifyR2Action("AbortMultipartUpload")).toBe("free");
	});

	it("sums D1 daily usage, latest D1 storage, and R2 monthly peak storage & ops", () => {
		const report = aggregateAccountUsage(
			{
				d1AnalyticsAdaptiveGroups: [
					{ sum: { rowsRead: 1500, rowsWritten: 20 } },
					{ sum: { rowsRead: 500, rowsWritten: 30 } },
				],
				d1StorageAdaptiveGroups: [
					{ dimensions: { databaseId: "a", date: "2026-12-24" }, max: { databaseSizeBytes: 1000 } },
					{ dimensions: { databaseId: "a", date: "2026-12-25" }, max: { databaseSizeBytes: 2000 } },
					{ dimensions: { databaseId: "b", date: "2026-12-24" }, max: { databaseSizeBytes: 3000 } },
				],
				r2StorageAdaptiveGroups: [
					{ dimensions: { bucketName: "b1" }, max: { payloadSize: 4000, metadataSize: 100 } },
					{ dimensions: { bucketName: "b2" }, max: { payloadSize: 1000, metadataSize: 50 } },
				],
				r2OperationsAdaptiveGroups: [
					{ dimensions: { actionType: "PutObject" }, sum: { requests: 120 } },
					{ dimensions: { actionType: "GetObject" }, sum: { requests: 450 } },
					{ dimensions: { actionType: "DeleteObjects" }, sum: { requests: 15 } },
				],
			},
			new Date("2026-12-25T12:00:00Z"),
		);

		expect(report.period).toEqual({ utcDate: "2026-12-25", utcMonth: "2026-12" });
		expect(report.d1).toEqual({ rowsRead: 2000, rowsWritten: 50, storageBytes: 5000 });
		expect(report.r2).toEqual({ peakStorageBytes: 5150, classA: 120, classB: 450 });
	});
});
