import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Eye, FileSpreadsheet, RefreshCw, Search, ShieldAlert, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Field, LoadingRows, PageHeader, Panel } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { FilterSelect, Pager, SearchInput, fmtDate } from "@/components/app/table-kit";
import { useDeletedCandidates, useExcelInspect } from "@/hooks/use-api";
import type { DeletedCandidateRecord } from "@/lib/api/types";
import type { ListQuery, DeletionStatus, DeletionSource } from "@/lib/api/types";

type SearchParams = {
  q?: string;
  status?: string;
  source?: string;
  page?: number;
};

export const Route = createFileRoute("/deleted-candidates")({
  validateSearch: (s: Record<string, unknown>) => {
    const result: SearchParams = {
      page: typeof s["page"] === "number" ? (s["page"] as number) : 1,
    };
    if (typeof s["q"] === "string") result.q = s["q"];
    if (typeof s["status"] === "string") result.status = s["status"];
    if (typeof s["source"] === "string") result.source = s["source"];
    return result;
  },
  head: () => ({
    meta: [
      { title: "Deleted & Excluded Candidates · RecruitFlow" },
      { name: "description", content: "Audit log of candidates removed from the OneDrive Excel workbook." },
      { property: "og:title", content: "Deleted & Excluded Candidates · RecruitFlow" },
      { property: "og:description", content: "Audit log of candidates removed from the OneDrive Excel workbook." },
    ],
  }),
  component: DeletedCandidatesPage,
});

function DeletedCandidatesPage() {
  const searchParams = Route.useSearch();
  const [search, setSearch] = useState(searchParams.q ?? "");
  const [status, setStatus] = useState(searchParams.status ?? "all");
  const [source, setSource] = useState(searchParams.source ?? "all");
  const [page, setPage] = useState(searchParams.page ?? 1);
  const [selectedRecord, setSelectedRecord] = useState<DeletedCandidateRecord | null>(null);

// Type guards for safe query values
const isDeletionStatus = (val: string): val is DeletionStatus =>
  val === "DETECTED_REMOVAL" || val === "EXCLUDED" || val === "RESTORED";

const isDeletionSource = (val: string): val is DeletionSource =>
  val === "EXCEL" || val === "DATABASE" || val === "SYSTEM";

  const query: ListQuery = { page };
  if (search.trim()) query.search = search.trim();
  if (status !== "all") query['status'] = status as any;
  if (source !== "all") query['source'] = source as any;

  const { data, isLoading, error, refetch } = useDeletedCandidates(query);
  const inspect = useExcelInspect();

  return (
    <>
      <PageHeader
        title="Deleted / Excluded Candidates"
        description="Tracks candidate rows removed from the OneDrive Excel workbook compared against verified baseline snapshots. PostgreSQL candidate data remains safe and preserved."
        actions={
          <Button
            size="sm"
            disabled={inspect.isPending}
            onClick={() => inspect.mutate()}
          >
            <RefreshCw className={inspect.isPending ? "animate-spin" : ""} />
            {inspect.isPending ? "Inspecting…" : "Inspect Workbook"}
          </Button>
        }
      />

      <Panel>
        {/* Filters and search toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Search by ID, Name, or UUID…"
            />
            <FilterSelect
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              label="Status"
              options={[
                { value: "DETECTED_REMOVAL", label: "Detected Removal" },
                { value: "EXCLUDED", label: "Excluded" },
                { value: "RESTORED", label: "Restored" },
              ]}
            />
            <FilterSelect
              value={source}
              onChange={(v) => {
                setSource(v);
                setPage(1);
              }}
              label="Removed From"
              options={[
                { value: "EXCEL", label: "Excel Workbook" },
                { value: "DATABASE", label: "Database" },
                { value: "SYSTEM", label: "System" },
              ]}
            />
          </div>
          <div className="text-xs text-muted-foreground">
            Total removals tracked: <span className="font-semibold text-foreground">{data?.total ?? 0}</span>
          </div>
        </div>

        {/* Content table */}
        {error ? (
          <div className="p-4">
            <ErrorState error={error} onRetry={refetch} />
          </div>
        ) : isLoading ? (
          <LoadingRows rows={5} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<UserX className="size-6 text-muted-foreground" />}
            title="No deleted records detected"
            description={
              search || status !== "all" || source !== "all"
                ? "No removal records match the selected filters."
                : "All baseline candidate rows remain present in the OneDrive Excel workbook. When a row is removed in Excel, clicking 'Inspect Workbook' will record the deletion event here."
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">Candidate Number</TableHead>
                  <TableHead>Candidate Name</TableHead>
                  <TableHead>Candidate UUID</TableHead>
                  <TableHead>Removed From</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last Seen in Excel</TableHead>
                  <TableHead>Detected At</TableHead>
                  <TableHead className="w-24 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      {row.candidateNumber || "—"}
                    </TableCell>
                    <TableCell className="font-medium text-foreground">
                      {row.candidateName || "Unknown"}
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-muted-foreground select-all">
                      {row.candidateId}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.source} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {fmtDate(row.lastSeenAt, true)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {fmtDate(row.detectedAt, true)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedRecord(row)}
                        title="View details"
                      >
                        <Eye className="size-3.5" /> View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager
              page={page}
              pageSize={10}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </Panel>

      {/* Details Dialog */}
      <Dialog open={!!selectedRecord} onOpenChange={(open) => !open && setSelectedRecord(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="size-5 text-warning" />
              Removal Record Details
            </DialogTitle>
            <DialogDescription>
              Preserved snapshot and audit information for candidate removed from Excel.
            </DialogDescription>
          </DialogHeader>

          {selectedRecord && (
            <div className="space-y-4 text-xs">
              <div className="rounded-md border p-3 space-y-2 bg-muted/40">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Candidate Number:</span>
                  <span className="font-mono font-medium">{selectedRecord.candidateNumber || "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Candidate Name:</span>
                  <span className="font-medium">{selectedRecord.candidateName || "Unknown"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Candidate UUID:</span>
                  <span className="font-mono select-all">{selectedRecord.candidateId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Removal Source:</span>
                  <StatusBadge status={selectedRecord.source} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tracking Status:</span>
                  <StatusBadge status={selectedRecord.status} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Last Verified in Excel:</span>
                  <span>{fmtDate(selectedRecord.lastSeenAt, true)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Detection Timestamp:</span>
                  <span>{fmtDate(selectedRecord.detectedAt, true)}</span>
                </div>
                {selectedRecord.restoredAt && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Restored At:</span>
                    <span>{fmtDate(selectedRecord.restoredAt, true)}</span>
                  </div>
                )}
              </div>

              {selectedRecord.details && (
                <div>
                  <p className="font-medium mb-1.5 text-foreground">Preserved Snapshot Values:</p>
                  <pre className="max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] text-muted-foreground">
                    {JSON.stringify(selectedRecord.details, null, 2)}
                  </pre>
                </div>
              )}

              <p className="text-[11px] text-muted-foreground border-t pt-2">
                Note: This record represents an Excel-row removal. The underlying candidate record in PostgreSQL is preserved and was not modified.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

