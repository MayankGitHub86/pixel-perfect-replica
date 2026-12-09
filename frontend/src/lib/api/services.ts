// Centralized data-access layer. All pages call these functions to communicate with the RecruitFlow backend.
import { apiRequest } from "./client";
import type {
  Application,
  ApplicationStatus,
  AuditLog,
  AuthUser,
  Candidate,
  CandidateDetail,
  CandidatePatch,
  DeletedCandidateRecord,
  EmailRecord,
  ExcelSyncStatus,
  ExcelInspectionResult,
  HealthStatus,
  ListQuery,
  MicrosoftStatus,
  Paginated,
  ProcessingJob,
  ReviewItem,
} from "./types";

export type DataMode = "live";

export function createServices(_mode: DataMode = "live") {
  return {
    mode: "live" as const,
    authMe: (): Promise<{ user: AuthUser }> => apiRequest("/api/auth/me"),
    authLogin: (email: string, password: string): Promise<{ user: AuthUser; expiresAt: string }> =>
      apiRequest("/api/auth/login", { method: "POST", body: { email, password } }),
    authLogout: (): Promise<{ success: boolean }> =>
      apiRequest("/api/auth/logout", { method: "POST" }),
    health: (): Promise<HealthStatus> => apiRequest("/api/health"),

    listCandidates: (q: ListQuery): Promise<Paginated<Candidate>> =>
      apiRequest("/api/candidates", { query: q }),

    getCandidate: (id: string): Promise<CandidateDetail> =>
      apiRequest(`/api/candidates/${encodeURIComponent(id)}`),

    updateCandidate: (id: string, patch: CandidatePatch): Promise<Candidate> =>
      apiRequest(`/api/candidates/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),

    deleteCandidate: (id: string): Promise<{ success: boolean; message: string }> =>
      apiRequest(`/api/candidates/${encodeURIComponent(id)}`, { method: "DELETE" }),

    listApplications: (q: ListQuery): Promise<Paginated<Application>> =>
      apiRequest("/api/applications", { query: q }),

    updateApplicationStatus: (id: string, status: ApplicationStatus): Promise<Application> =>
      apiRequest(`/api/applications/${encodeURIComponent(id)}/status`, { method: "PATCH", body: { status } }),

    listEmails: (q: ListQuery): Promise<Paginated<EmailRecord>> =>
      apiRequest("/api/emails", { query: q }),

    listJobs: (q: ListQuery): Promise<Paginated<ProcessingJob>> =>
      apiRequest("/api/jobs", { query: q }),

    retryJob: (id: string): Promise<ProcessingJob> =>
      apiRequest(`/api/jobs/${encodeURIComponent(id)}/retry`, { method: "POST" }),

    excelStatus: (): Promise<ExcelSyncStatus> => apiRequest("/api/excel-sync/status"),
    excelTest: (): Promise<{ ok: boolean; message: string }> =>
      apiRequest("/api/excel-sync/test", { method: "POST" }),
    listDeletedCandidates: (q: ListQuery): Promise<Paginated<DeletedCandidateRecord>> =>
      apiRequest("/api/excel-sync/deleted-candidates", { query: q }),
    excelInspect: (): Promise<ExcelInspectionResult> =>
      apiRequest("/api/excel-sync/inspect", { method: "POST" }),
    excelRun: (): Promise<{ queued: number }> =>
      apiRequest("/api/excel-sync/run", { method: "POST" }),

    listAudit: (q: ListQuery): Promise<Paginated<AuditLog>> =>
      apiRequest("/api/audit-logs", { query: q }),

    listReview: async (): Promise<ReviewItem[]> => {
      const res = await apiRequest<Paginated<Candidate>>("/api/candidates", {
        query: { processingStatus: "needs_review", pageSize: 100 },
      });
      return res.items.map((c) => ({
        id: `REV-${c.id}`,
        candidateId: c.id,
        candidateName: c.name,
        attachment: c.resumeFileName ?? "unknown",
        fields: c.reviewFields.map((f) => ({
          field: f as ReviewItem["fields"][number]["field"],
          extracted: null,
          confidence: null,
          reason: null,
          evidence: null,
        })),
      }));
    },

    microsoftStatus: (): Promise<MicrosoftStatus> =>
      apiRequest("/api/integrations/microsoft/status"),
    microsoftDisconnect: (): Promise<{ success: boolean; removedConnections: number }> =>
      apiRequest("/api/integrations/microsoft/disconnect", { method: "POST" }),
    /** Backend OAuth initiation URL — the browser navigates there; no credentials are handled here. */
    microsoftConnectPath: "/api/integrations/microsoft/connect",
  };
}

export type Services = ReturnType<typeof createServices>;
