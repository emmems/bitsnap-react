import { rpcProvider, useMutation } from "../rpc-provider";
import { clearQrCache } from "./components/products/ticket/qr-cache";
import { clearPendingEmailChanges } from "./email-change-pending";
import { usePanelConfig } from "./PanelProvider";
import { clearPanelSession, getPanelSession } from "./session-storage";

/** Ends the session on the server and here; here also when the server cannot be reached. */
export function useEndSession(): () => Promise<void> {
  const { projectID, host } = usePanelConfig();
  const { mutateAsync: logoutUserAsync } = useMutation(rpcProvider.publicApi.userPanelLogout);
  return async () => {
    const accessToken = getPanelSession(projectID, host);
    try {
      if (accessToken) await logoutUserAsync({ accessToken });
    } catch {
      // Offline, or the session is over already.
    }
    clearPanelSession(projectID, host);
    clearPendingEmailChanges(host);
    clearQrCache();
  };
}
