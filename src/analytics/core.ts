import {
  createTracker as coreCreateTracker,
  initTracker as coreInitTracker,
  type Tracker,
  type TrackerOptions,
} from "@bitsnap/core/analytics";
import { SDK_VERSION } from "../version";

const DEFAULT_REACT_SDK = `bitsnap-react@${SDK_VERSION}`;

export function createTracker(options: TrackerOptions): Tracker {
  return coreCreateTracker({
    ...options,
    sdk: options.sdk ?? DEFAULT_REACT_SDK,
  });
}

export function initTracker(options: TrackerOptions): Tracker {
  return coreInitTracker({
    ...options,
    sdk: options.sdk ?? DEFAULT_REACT_SDK,
  });
}

export {
  connectConsentManager,
  DEFAULT_ENDPOINT,
  getTracker,
  isPageType,
  noopTracker,
  packEvents,
  resetTracker,
  setAnalyticsConsent,
  startAutoPageViews,
  uuidv7,
  VISITOR_HEADER,
  visitorHeaders,
  type BrowserEventName,
  type ConsentSource,
  type TrackExtra,
  type Tracker,
  type TrackerOptions,
} from "@bitsnap/core/analytics";
