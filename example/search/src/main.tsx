import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { SearchEmbedOptions } from "../../../src/search/embed";
import embedUrl from "../../../dist/embed/bitsnap-search.js?url";
import { App, searchProps } from "./App";
import { installSearchMocks, watchLiveSearch } from "./mocks";
import "./styles.css";

// See README.md for the URL parameters.
const params = new URLSearchParams(location.search);
const html = document.documentElement;
html.dataset.place = params.get("place") ?? "wide";
if (params.get("theme") === "dark") html.classList.add("dark");
if (params.get("host") === "hostile") void import("./hostile.css");

document.getElementById("root")!.innerHTML = `
  <header>
    <a class="logo" href="/">Kubkarnia</a>
    <nav><a href="#nowosci">Nowości</a><a href="#kubki">Kubki</a><a href="#o-nas">O nas</a></nav>
    <div id="search"></div>
    <button type="button" class="cart">Koszyk</button>
  </header>
  <main>
    <h1>Naczynia z drugiego sortu</h1>
    <p>Pełnowartościowe kubki i miski z małą skazą, prosto z pracowni.</p>
    <div class="grid">${"<div></div>".repeat(12)}</div>
    <output id="log"></output>
  </main>`;

const log = (line: string) => {
  document.getElementById("log")!.append(`${line}\n`);
};
if (params.get("state") === "live") watchLiveSearch(params.get("clicks") === "1", log);
else installSearchMocks(params.get("state"), Number(params.get("latency") ?? 120), log);
const mountPoint = document.getElementById("search")!;
const navigate = (href: string) => log(`navigate ${href}`);

if (params.get("view") === "embed") {
  // The embed takes what it can from `data-*`; functions go through the queue.
  const { groups, projectID: project, locale } = searchProps(params);
  const theme = params.get("theme") ?? "light";
  const change: Partial<SearchEmbedOptions> = { groups, navigate };
  (window.BitsnapSearchQueue ??= []).push(["update", change]);
  const script = document.createElement("script");
  script.src = embedUrl;
  Object.assign(script.dataset, {
    project,
    locale,
    target: "#search",
    mode: params.get("mode") ?? "inline",
    resultsHref: "/szukaj",
    theme,
    ...(params.get("own") === "1" && {
      kinds: "product,category",
      productHref: "/sklep/product/{slug}",
      categoryHref: "/sklep/kategoria/{slug}",
    }),
  });
  document.head.append(script);
} else {
  createRoot(mountPoint).render(
    <StrictMode>
      <App params={params} onNavigate={navigate} />
    </StrictMode>,
  );
}

// ?q=kubek types the query once the box is there (?open=1 opens an overlay first).
const q = params.get("q");
if (q || params.get("open") === "1") {
  const timer = setInterval(() => {
    const scope = mountPoint.querySelector("bitsnap-search")?.shadowRoot ?? mountPoint;
    const input = scope.querySelector<HTMLInputElement>("input");
    if (!input) return;
    clearInterval(timer);
    scope.querySelector<HTMLElement>("[data-bitsnap-search-slot=trigger]")?.click();
    mountPoint.querySelector<HTMLElement>(".own-button")?.click();
    setTimeout(() => {
      input.focus();
      if (q) document.execCommand("insertText", false, q);
    }, 50);
  }, 30);
}
