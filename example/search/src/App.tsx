import { useState } from "react";
import { ShopSearch, type SearchGroup, type ShopSearchProps } from "bitsnap-react/search";

const designers = [
  { title: "Kuba Nowicki", href: "/projektanci/kuba-nowicki", snippet: "Ceramika użytkowa", imageUrl: "/img/osoba-2.svg" },
  { title: "Żaneta Łuczak", href: "/projektanci/zaneta-luczak", snippet: "Kubki i miski z kamionki", imageUrl: "/img/osoba-1.svg" },
  { title: "Studio Glina", href: "/projektanci/studio-glina", snippet: "Porcelana", imageUrl: "/img/osoba-2.svg" },
];

const posts = [
  { title: "Jak dbać o kubek z gliny", href: "/blog/jak-dbac-o-kubek", snippet: "Zmywarka, mikrofala i osad z herbaty." },
  { title: "Skąd się biorą kubki z drugiego sortu", href: "/blog/drugi-sort", snippet: "Mała skaza, pełna wartość." },
];

/** A shop with its own front end: its links, its groups of results. */
const ownGroups: SearchGroup[] = [
  { id: "designers", title: "Projektanci", items: designers },
  {
    id: "blog",
    title: "Blog",
    items: async (query) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return posts.filter((post) => post.title.toLowerCase().includes(query.toLowerCase().slice(0, 3)));
    },
  },
];

const brand: ShopSearchProps["appearance"] = {
  tokens: {
    fontFamily: "var(--site-font)",
    accent: "var(--site-brand)",
    background: "var(--site-paper)",
    surface: "var(--site-tint)",
    hoverSurface: "var(--site-tint)",
    activeSurface: "var(--site-tint-strong)",
    border: "var(--site-line)",
    controlRadius: "0px",
    radius: "0px",
  },
  elements: { root: { className: "site-search" } },
};

export function searchProps(params: URLSearchParams): ShopSearchProps {
  const own = params.get("own") === "1";
  const look = params.get("tokens") === "brand" ? brand : undefined;
  return {
    projectID: params.get("project") ?? "Rz8K",
    locale: params.get("locale") ?? "pl-PL",
    mode: (params.get("mode") as ShopSearchProps["mode"]) ?? "inline",
    resultsHref: params.get("results") === "0" ? undefined : "/szukaj",
    appearance: { ...look, theme: (params.get("theme") as "light" | "dark" | "auto") ?? "light" },
    ...(own && {
      kinds: ["product", "category"] as const,
      productHref: (product) => `/sklep/product/${product.slug}`,
      categoryHref: (category) => `/sklep/kategoria/${category.slug}`,
      groups: ownGroups,
    }),
  };
}

export function App({ params, onNavigate }: { params: URLSearchParams; onNavigate: (href: string) => void }) {
  const [open, setOpen] = useState(params.get("open") === "mounted");
  const props = searchProps(params);
  const overlay = props.mode === "overlay";
  return (
    <>
      {overlay && (
        <button type="button" className="own-button" onClick={() => setOpen(true)}>
          Szukaj
        </button>
      )}
      <ShopSearch
        {...props}
        navigate={params.get("navigate") === "0" ? undefined : onNavigate}
        {...(overlay && { open, onOpenChange: setOpen })}
      />
    </>
  );
}
