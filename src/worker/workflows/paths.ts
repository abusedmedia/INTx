const WORKFLOW_RUN_PATH = /^\/api\/workflows\/[^/]+\/run$/;
const WORKFLOW_STATUS_PATH = /^\/api\/workflows\/[^/]+\/runs\/[^/]+$/;

export function isWorkflowRunRequest(method: string, path: string): boolean {
  if (method === "POST" && WORKFLOW_RUN_PATH.test(path)) return true;
  return method === "GET" && WORKFLOW_STATUS_PATH.test(path);
}
