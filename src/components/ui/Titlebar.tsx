import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import type { TitlebarConfig } from "@/config/map-config";

/**
 * The optional bar above the map (`titlebar` in map.json): a logo at the left
 * and a title centred on the bar's full width.
 *
 * It degrades in two steps as the window narrows, decided by measurement
 * rather than fixed breakpoints, so a longer title in another config still
 * gives way at the right width:
 *
 *   full   — logo and title, while the logo fits in the gutter left of the title
 *   title  — the logo hides; the title is the part that identifies the map
 *   hidden — not even the title fits; the whole bar collapses to zero height
 *
 * A collapsed bar stays MOUNTED and laid out (height 0, `visibility: hidden`),
 * never `display: none`: its width and the title's and logo's natural widths
 * keep being measurable, which is what lets it come back when the window widens.
 *
 * The bar sits in normal flow above `<main>`, so everything positioned inside
 * the map area moves down with it. The fixed-position dialogs cannot see that,
 * so the rendered height is published as `--titlebar-h` on <html> for them.
 */

/** Horizontal padding of the bar, each side (`px-4`). */
export const TITLEBAR_PAD = 16;
/** Minimum clear space between the logo and the centred title. */
export const TITLEBAR_GAP = 24;
/** Bar height when shown; `h-16`. Kept as one value for the CSS variable. */
const BAR_HEIGHT = "4rem";

export type TitlebarFit = "full" | "title" | "hidden";

/**
 * Which parts fit in a bar `barW` px wide, given the title's and logo's natural
 * widths (0 = absent). The title is centred on the whole bar, so the logo only
 * gets the left half of what the title leaves over.
 */
export function titlebarFit(barW: number, titleW: number, logoW: number): TitlebarFit {
  const inner = barW - 2 * TITLEBAR_PAD;
  if (inner <= 0) return "hidden";
  if (titleW <= 0) return logoW > 0 && logoW <= inner ? "full" : "hidden";
  if (titleW > inner) return "hidden";
  if (logoW > 0 && logoW + TITLEBAR_GAP <= (inner - titleW) / 2) return "full";
  return "title";
}

/** Whether `config` asks for a bar with something in it. */
export function titlebarActive(config: TitlebarConfig | undefined): config is TitlebarConfig {
  return !!config && config.active && !!(config.title || config.logo);
}

export function Titlebar(props: { config: TitlebarConfig | undefined }) {
  return (
    <Show when={titlebarActive(props.config) ? props.config : undefined} keyed>
      {(config) => <TitlebarBar title={config.title} logo={config.logo} />}
    </Show>
  );
}

function TitlebarBar(props: { title?: string; logo?: string }) {
  let header: HTMLElement | undefined;
  let titleEl: HTMLSpanElement | undefined;
  let logoEl: HTMLImageElement | undefined;
  const [logoFailed, setLogoFailed] = createSignal(false);
  const [fit, setFit] = createSignal<TitlebarFit>("hidden");

  const measure = () => {
    if (!header) return;
    const logoW = logoEl && !logoFailed() && logoEl.complete ? logoEl.offsetWidth : 0;
    setFit(titlebarFit(header.clientWidth, titleEl?.offsetWidth ?? 0, logoW));
  };

  onMount(() => {
    const observer = new ResizeObserver(measure);
    for (const el of [header, titleEl, logoEl]) if (el) observer.observe(el);
    measure();
    onCleanup(() => observer.disconnect());
  });

  // A failed logo must drop out of the fit, so re-measure when it does.
  createEffect(() => {
    logoFailed();
    measure();
  });

  createEffect(() => {
    const height = fit() === "hidden" ? "0px" : BAR_HEIGHT;
    document.documentElement.style.setProperty("--titlebar-h", height);
  });
  onCleanup(() => document.documentElement.style.removeProperty("--titlebar-h"));

  return (
    <header
      ref={header}
      class="relative z-40 grid w-full shrink-0 grid-cols-[1fr_auto_1fr] items-center overflow-hidden bg-[#F3F7FB] px-4 shadow-[0_2px_6px_rgba(0,0,0,0.12)]"
      classList={{ "h-16": fit() !== "hidden", "invisible h-0": fit() === "hidden" }}
      aria-hidden={fit() === "hidden" ? "true" : undefined}
    >
      <div class="flex min-w-0 items-center justify-self-start">
        <Show when={props.logo && !logoFailed()}>
          <img
            ref={logoEl}
            src={props.logo}
            alt="Logo"
            class="block h-10 w-auto max-w-none"
            classList={{ invisible: fit() !== "full" }}
            onLoad={measure}
            onError={() => setLogoFailed(true)}
          />
        </Show>
      </div>
      <Show when={props.title}>
        <span
          ref={titleEl}
          class="whitespace-nowrap text-xl font-bold text-[#174A7C] sm:text-2xl"
        >
          {props.title}
        </span>
      </Show>
    </header>
  );
}
