import React from "react";

import type { TurnstileAction } from "./protocol";
import { TurnstileChallenge } from "./TurnstileChallenge";

/** What a form hook gives in `captcha`: spread it on `FormCaptcha`. */
export type FormCaptchaBinding = {
  action: TurnstileAction;
  formContext: string;
  /** New for every challenge. */
  attempt: string;
  /** Remounts the challenge when the attempt id has to stay the same. */
  round?: number;
  host?: string;
  locale: string;
  onToken(token: string): void;
  onFailure(): void;
};

export type FormCaptchaProps = FormCaptchaBinding & {
  /** Theme of the check. Without it, the visitor's system setting. */
  theme?: "light" | "dark";
  className?: string;
  style?: React.CSSProperties;
};

const css = `
[data-bitsnap-captcha]{font-family:inherit;color:inherit}
[data-bitsnap-captcha] section{display:grid;gap:8px;justify-items:start}
[data-bitsnap-captcha] iframe{display:block;width:100%;height:150px;border:0;background:transparent}
[data-bitsnap-captcha] button{min-height:24px;padding:0;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
[data-bitsnap-captcha] p{margin:0;font-size:14px}
`;

/** The security check of a form you draw yourself. It needs no stylesheet. */
export function FormCaptcha({ round = 0, theme, className, style, ...binding }: FormCaptchaProps) {
  return (
    <div data-bitsnap-captcha="" className={className} style={style}>
      <style>{css}</style>
      <TurnstileChallenge key={`${binding.attempt}:${round}`} theme={theme} {...binding} />
    </div>
  );
}
