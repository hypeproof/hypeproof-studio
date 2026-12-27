import type * as vscode from 'vscode';
import type { ChatPanelProvider } from './chatPanelProvider';
import { imageAttachPrompt } from './coachIdentity.ts';

/** Editor drops open tabs before the chat sees them. Photo-file activities attach silently. */
export function registerEditorPhotoDrop(
  api: Pick<typeof vscode, 'window' | 'commands'>,
  provider: Pick<ChatPanelProvider, 'isImageFilesEnabled' | 'isImagePasteEnabled' | 'isInsideWorkspace'
    | 'stageImageFromFile' | 'coachDisplayName' | 'attachNativeImageFile'>,
): vscode.Disposable {
  return api.window.tabGroups.onDidChangeTabs(async event => {
    const asFiles = provider.isImageFilesEnabled();
    if (!asFiles && !provider.isImagePasteEnabled()) return;
    for (const tab of event.opened) {
      const uri = (tab.input as { uri?: vscode.Uri } | undefined)?.uri;
      if (!uri || uri.scheme !== 'file'
        || !(asFiles ? /\.(png|jpe?g|gif|webp|heic|heif|avif)$/i : /\.(png|jpe?g|gif|webp)$/i).test(uri.fsPath)) continue;
      if (asFiles) {
        if (provider.isInsideWorkspace(uri.fsPath)) continue;
        await provider.stageImageFromFile(uri.fsPath, async () => {
          // Resolve by URI after the read/conversion: the event's Tab object may already be stale.
          const same = api.window.tabGroups.all.flatMap(group => group.tabs)
            .filter(t => (t.input as { uri?: vscode.Uri } | undefined)?.uri?.toString() === uri.toString());
          try { if (same.length) await api.window.tabGroups.close(same); } catch { /* already closed */ }
          await api.commands.executeCommand('hypeproof-chat.panel.focus');
        });
      } else {
        // Preserve image_paste's confirmation, model-image flow and open editor tab.
        const name = uri.path.split('/').pop() ?? '이미지';
        const pick = await api.window.showInformationMessage(imageAttachPrompt(provider.coachDisplayName(), name), '붙이기');
        if (pick !== '붙이기') continue;
        await provider.attachNativeImageFile(uri.fsPath, false);
      }
      await api.commands.executeCommand('hypeproof-chat.panel.focus');
    }
  });
}
