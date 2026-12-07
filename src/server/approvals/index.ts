import "server-only";
import { writeAudit } from "@/server/audit/log";
import { createApprovalService, type ApprovalService } from "./service";
import { dbApprovalStore } from "./store";

let service: ApprovalService | undefined;

export function getApprovalService(): ApprovalService {
  service ??= createApprovalService({ store: dbApprovalStore, audit: writeAudit });
  return service;
}
