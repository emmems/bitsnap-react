import type { GetThemeOutput } from "./types";

let config: PanelConfig = {
  projectID: undefined,
  loginURL: "/panel/login",
  panelURL: undefined,
  theme: undefined,
  host: undefined,
  allowedReturnOrigins: [],
};

let allowedReturnOrigins: string[] = [];

export interface PanelConfig {
  projectID?: string;
  loginURL?: string;
  /** Where the buyer goes after signing in; see {@link setPanelURL}. */
  panelURL?: string;
  theme?: GetThemeOutput;
  host?: string;
  allowedReturnOrigins: string[];
}

export function setPanelConfig(newConfig: Partial<PanelConfig>): void {
  config = { ...config, ...newConfig };
}

export function getPanelConfig(): PanelConfig {
  return config;
}

export function setProjectID(projectID: string): void {
  config.projectID = projectID;
}

export function setTheme(theme: GetThemeOutput): void {
  config.theme = theme;
}

export function setLoginURL(loginURL: string): void {
  config.loginURL = loginURL;
}

/**
 * The page with the panel, for the way back from the login page. Needed only
 * when the login page's address has no "login" in it that, taken out, leaves
 * the panel's address (`/panel/login` and `/panel/`).
 */
export function setPanelURL(panelURL: string): void {
  config.panelURL = panelURL;
}

export function setHost(host: string): void {
  config.host = host;
}

export function setAllowedReturnOrigins(origins: string[]): void {
  allowedReturnOrigins = origins;
  config = { ...config, allowedReturnOrigins: origins };
}

export function getAllowedReturnOrigins(): string[] {
  return allowedReturnOrigins;
}
