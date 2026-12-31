import { createContext, useContext } from "react";

/** REQ-H17 — the host's sentence for a child's seat (config.reportInstead); undefined where the report form stays. */
export const ReportInstead = createContext<string | undefined>(undefined);
export const useReportInstead = () => useContext(ReportInstead);

/** Stands where a report button would: words only, nothing to press. */
export function AskAdult({ text }: { text: string }) {
  return <span className="hps-ask-adult" role="note" data-ask-adult="">{text}</span>;
}
