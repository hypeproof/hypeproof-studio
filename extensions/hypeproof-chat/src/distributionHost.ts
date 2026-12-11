import * as vscode from "vscode";
import { masRefusal, type MasSurface } from "./distribution";

/**
 * REQ-STUDIO-MAS-DISTRIBUTION — a command handler's first line for a surface a Mac App Store build
 * closes: shows the refusal and returns true so the handler stops. Returns false on `direct`, so the
 * handler runs exactly as before. Like refuseOnChildSeat, the check in the handler is what refuses
 * every caller: menus, the command palette, executeCommand and webview messages.
 */
export function refuseOnMas(surface: MasSurface): boolean {
  const message = masRefusal(surface);
  if (!message) return false;
  void vscode.window.showInformationMessage(message);
  return true;
}
