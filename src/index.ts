/*
  dom-snap: Capture DOM elements to Canvas/DataURL/Blob/SVG with full style preservation

  Features:
  - Computed style inlining for all descendants
  - Pseudo-elements (::before/::after) via injected scoped CSS
  - Backgrounds, gradients, filters, transforms
  - External images inlined as data: URIs
  - @font-face embedding where accessible
  - Scaling (retina export)
  - PNG/JPEG/WebP/SVG outputs
  - Promise-based, SSR-safe exports
*/

type ImageFormat = "png" | "jpeg" | "webp" | "svg";

export interface CaptureOptions {
  scale?: number; // canvas pixel ratio
  format?: ImageFormat;
  quality?: number; // 0..1 for jpeg/webp
  background?: "auto" | string | HTMLElement; // fill behind element
  includeFonts?: boolean; // try to inline @font-face
  includePseudo?: boolean; // add ::before/::after
  crossOrigin?: "anonymous" | "use-credentials"; // for network fetches
}

const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

function assertBrowser() {
  if (!isBrowser) throw new Error("dom-snap can only run in a browser environment");
}

function toBase64(str: string): string {
  // btoa on UTF-8 string requires encoding
  return btoa(unescape(encodeURIComponent(str)));
}

async function fetchAsDataURL(url: string, crossOrigin?: CaptureOptions["crossOrigin"]): Promise<string> {
  const res = await fetch(url, { credentials: crossOrigin === "use-credentials" ? "include" : "same-origin" }).catch(() => null);
  if (!res || !res.ok) throw new Error(`Failed to fetch resource: ${url}`);
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function extractUrls(value: string): string[] {
  const urls: string[] = [];
  const urlRegex = /url\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = urlRegex.exec(value))) {
    const group = m[1];
    if (!group) continue;
    let raw = group.trim().replace(/^['"]|['"]$/g, "");
    if (raw.startsWith("data:")) continue;
    if (raw.startsWith("#")) continue; // local fragment (e.g., filter url(#id))
    urls.push(raw);
  }
  return urls;
}

async function replaceUrlsWithData(value: string, crossOrigin?: CaptureOptions["crossOrigin"]): Promise<string> {
  const urls = extractUrls(value);
  let out = value;
  for (const u of urls) {
    try {
      const data = await fetchAsDataURL(u, crossOrigin);
      const pattern = new RegExp(`url\\((['\"]?)${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1\\)`, "g");
      out = out.replace(pattern, `url('${data}')`);
    } catch {
      // ignore; keep original URL
    }
  }
  return out;
}

function getAllNodes(root: HTMLElement): HTMLElement[] {
  return [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
}

async function inlineElementStyles(original: HTMLElement, clone: HTMLElement, crossOrigin?: CaptureOptions["crossOrigin"]) {
  const computed = window.getComputedStyle(original);
  for (const prop of Array.from(computed)) {
    let val = computed.getPropertyValue(prop);
    if (val && val.includes("url(")) {
      val = await replaceUrlsWithData(val, crossOrigin);
    }
    clone.style.setProperty(prop, val, computed.getPropertyPriority(prop));
  }

  // Special cases: <img src>, <canvas>, <video poster>
  if (original.tagName === "IMG") {
    const src = (original as HTMLImageElement).currentSrc || (original as HTMLImageElement).src;
    if (src) {
      try {
        (clone as HTMLImageElement).src = await fetchAsDataURL(src, crossOrigin);
      } catch {
        // leave as-is
      }
    }
  }
}

function cssTextFromComputed(computed: CSSStyleDeclaration): string {
  return Array.from(computed)
    .map((p) => `${p}: ${computed.getPropertyValue(p)}${computed.getPropertyPriority(p) ? " !important" : ""};`)
    .join(" ");
}

async function buildPseudoRules(original: HTMLElement, clone: HTMLElement, rootAttr: string, crossOrigin?: CaptureOptions["crossOrigin"]): Promise<string> {
  const rules: string[] = [];
  const originals = getAllNodes(original);
  const clones = getAllNodes(clone);
  originals.forEach((o, i) => {
    const c = clones[i];
    if (c) c.setAttribute(rootAttr, String(i));
  });

  for (let i = 0; i < originals.length; i++) {
  const o = originals[i];
  if (!o) continue;
    const sel = `[${rootAttr}='${i}']`;
    for (const pseudo of ["::before", "::after"]) {
  const comp = window.getComputedStyle(o, pseudo);
      const content = comp.getPropertyValue("content");
      if (!content || content === "none" || content === 'normal') continue;
      let cssText = cssTextFromComputed(comp);
      if (cssText.includes("url(")) {
        cssText = await replaceUrlsWithData(cssText, crossOrigin);
      }
      rules.push(`${sel}${pseudo} { ${cssText} }`);
    }
  }
  return rules.join("\n");
}

async function buildFontFaceCss(crossOrigin?: CaptureOptions["crossOrigin"]): Promise<string> {
  const chunks: string[] = [];
  const styleSheets: (CSSStyleSheet | string)[] = [];
  for (const ss of Array.from(document.styleSheets)) {
    try {
      // same-origin or CORS-enabled
      // accessing cssRules may throw for cross-origin
      void ss.cssRules; // touch to validate access
      styleSheets.push(ss);
    } catch {
      if ((ss as CSSStyleSheet).href) styleSheets.push((ss as CSSStyleSheet).href!);
    }
  }
  for (const sheet of styleSheets) {
    let cssText = "";
    if (typeof sheet === "string") {
      try {
        const res = await fetch(sheet, { credentials: crossOrigin === "use-credentials" ? "include" : "same-origin" });
        if (res.ok) cssText = await res.text();
      } catch {
        // ignore
      }
    } else {
      try {
        cssText = Array.from(sheet.cssRules).map((r) => (r as CSSRule).cssText).join("\n");
      } catch {
        // ignore
      }
    }
    if (!cssText) continue;
    // keep only @font-face blocks
    const fontFaces = cssText.match(/@font-face\s*\{[^}]*\}/g);
    if (!fontFaces) continue;
    for (let ff of fontFaces) {
      if (ff.includes("url(")) {
        ff = await replaceUrlsWithData(ff, crossOrigin);
      }
      chunks.push(ff);
    }
  }
  return chunks.join("\n");
}

function getElementBox(el: HTMLElement): { width: number; height: number } {
  const rect = el.getBoundingClientRect();
  return { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
}

async function buildSvgForElement(original: HTMLElement, options: CaptureOptions): Promise<string> {
  const scale = options.scale ?? 1;
  const { width, height } = getElementBox(original);

  // Deep clone and inline styles
  const clone = original.cloneNode(true) as HTMLElement;
  const originals = getAllNodes(original);
  const clones = getAllNodes(clone);
  for (let i = 0; i < originals.length; i++) {
    const o = originals[i];
    const c = clones[i];
    if (!o || !c) continue;
    await inlineElementStyles(o, c, options.crossOrigin);
  }

  const rootAttr = "data-dom-snap-id";
  let pseudoCss = "";
  if (options.includePseudo !== false) {
    pseudoCss = await buildPseudoRules(original, clone, rootAttr, options.crossOrigin);
  }

  const fontCss = options.includeFonts === false ? "" : await buildFontFaceCss(options.crossOrigin);

  // Background handling
  let bgStyle = "";
  if (options.background) {
    if (options.background === "auto") {
      const bodyBg = window.getComputedStyle(document.body).getPropertyValue("background");
      if (bodyBg && bodyBg !== "rgba(0, 0, 0, 0) none 0% 0% / auto repeat scroll padding-box border-box") {
        bgStyle = `background: ${bodyBg};`;
      }
    } else if (typeof options.background === "string") {
      bgStyle = `background: ${options.background};`;
    } else if (options.background instanceof HTMLElement) {
      const bg = window.getComputedStyle(options.background).getPropertyValue("background");
      bgStyle = `background: ${bg};`;
    }
    if (bgStyle.includes("url(")) bgStyle = await replaceUrlsWithData(bgStyle, options.crossOrigin);
  }

  // Wrap clone in XHTML namespace
  const wrapper = document.createElement("div");
  wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  wrapper.setAttribute(rootAttr, "root");
  wrapper.style.cssText = `${bgStyle} position: relative; width: ${width}px; height: ${height}px;`;
  wrapper.appendChild(clone);

  const styleTag = document.createElement("style");
  styleTag.textContent = `${fontCss}\n${pseudoCss}`.trim();
  if (styleTag.textContent) wrapper.prepend(styleTag);

  const xhtml = new XMLSerializer().serializeToString(wrapper);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}">
  <foreignObject x="0" y="0" width="100%" height="100%">
    ${xhtml}
  </foreignObject>
  <!-- dom-snap -->
</svg>`;
  return svg;
}

async function svgToCanvas(svg: string, width: number, height: number, scale: number): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "sync";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(width * scale);
      canvas.height = Math.ceil(height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("2D context not available"));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas);
    };
    img.onerror = (e) => reject(e);
    img.src = `data:image/svg+xml;base64,${toBase64(svg)}`;
  });
}

export async function toSvg(element: HTMLElement, options: CaptureOptions = {}): Promise<string> {
  assertBrowser();
  return buildSvgForElement(element, options);
}

export async function toCanvas(element: HTMLElement, options: CaptureOptions = {}): Promise<HTMLCanvasElement> {
  assertBrowser();
  const scale = options.scale ?? 1;
  const { width, height } = getElementBox(element);
  const svg = await buildSvgForElement(element, options);
  return svgToCanvas(svg, width, height, scale);
}

export async function toDataURL(element: HTMLElement, options: CaptureOptions = {}): Promise<string> {
  assertBrowser();
  if (options.format === "svg") {
    const svg = await toSvg(element, options);
    return `data:image/svg+xml;base64,${toBase64(svg)}`;
  }
  const canvas = await toCanvas(element, options);
  const type = `image/${options.format ?? "png"}`;
  const qual = options.quality ?? 0.92;
  return canvas.toDataURL(type, qual);
}

export async function toBlob(element: HTMLElement, options: CaptureOptions = {}): Promise<Blob> {
  assertBrowser();
  if (options.format === "svg") {
    const svg = await toSvg(element, options);
    return new Blob([svg], { type: "image/svg+xml" });
  }
  const canvas = await toCanvas(element, options);
  const type = `image/${options.format ?? "png"}`;
  const qual = options.quality ?? 0.92;
  return await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b as Blob), type, qual));
}

// Backwards-compatible default export matching previous API (returns Canvas)
export async function captureElement(element: HTMLElement, options: CaptureOptions = {}): Promise<HTMLCanvasElement> {
  return toCanvas(element, options);
}

export default captureElement;
