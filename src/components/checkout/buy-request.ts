/** The requests of the cart to `/buy`. Internal: `methods.ts` holds what the package exports. */
import { visitorHeaders } from "@/src/analytics/core";
import { analyticsVisitorHeaders } from "@/src/analytics/tools-identity";
import { clientHeaders } from "@/src/lib/client-header";
import { buyErrorFromResponse } from "./buy-error";
import { getLocale, getProjectID } from "./CartProvider";
import { buildURL } from "./helper.methods";
import type { LinkRequest } from "./link.request";
import { injectReferenceToRequestIfNeeded } from "./methods";

export async function readBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/** Headers and body of a cart request, as `/buy` and `/payment-methods` send them. */
export function cartRequestInit(projectID: string, request: LinkRequest) {
  request = injectReferenceToRequestIfNeeded(request);
  request.locale ??= getLocale();
  return {
    headers: {
      ...clientHeaders,
      ...visitorHeaders(projectID),
      ...analyticsVisitorHeaders(projectID),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(request),
  };
}

/** `createPaymentURL` without the report: the drawer tells the tools itself, with what it shows. */
export async function requestPaymentURL(request: LinkRequest) {
  const projectID = getProjectID();
  if (projectID == null) {
    throw new Error("No project ID found");
  }

  const result = await fetch(buildURL(projectID, "/buy"), {
    method: "POST",
    ...cartRequestInit(projectID, request),
  });

  if (result.status != 200) {
    const err = buyErrorFromResponse(result.status, await readBody(result), {
      projectID,
      productId: request.items[0]?.id,
    });
    console.warn("cannot create payment URL", result.status, err.error);
    return err;
  }

  const response: {
    url: string;
    sessionID: string;
    orderId?: string;
    projectId?: string;
  } = await result.json();

  return {
    url: response.url,
    ...(response.orderId != null ? { orderId: response.orderId } : {}),
    ...(response.projectId != null ? { projectId: response.projectId } : {}),
  };
}
