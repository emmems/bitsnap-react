import { CircleCheck, Info } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "../../../lib/utils";
import { Button } from "../../../ui/button";

/**
 * Why the buyer has to sign in now, and the button that does it. It takes the
 * place of what the buyer was using, so the message gets the focus: a screen
 * reader reads it, and the next Tab is the button.
 */
export function SignInNotice({
  tone,
  children,
  action,
  onAction,
}: {
  /** `ok`: what they asked for is done. `info`: it was not done yet. */
  tone: "ok" | "info";
  children: ReactNode;
  action: string;
  onAction: () => void;
}) {
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => message.current?.focus(), []);
  const Icon = tone === "ok" ? CircleCheck : Info;
  return (
    <>
      <div
        ref={message}
        tabIndex={-1}
        className={cn(
          "flex items-start gap-2 rounded-md p-3 text-sm leading-5 outline-none",
          tone === "ok" ? "bg-(--panel-ok-bg) text-(--panel-ok)" : "bg-(--panel-info-bg) text-(--panel-fg)",
        )}
      >
        <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone === "info" && "text-(--panel-info)")} />
        <div className="min-w-0 break-words">{children}</div>
      </div>
      <Button type="button" className="h-11 w-full" onClick={onAction}>
        {action}
      </Button>
    </>
  );
}
