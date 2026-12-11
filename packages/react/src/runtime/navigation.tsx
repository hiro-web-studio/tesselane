import type {
  AnchorHTMLAttributes,
  MouseEvent,
} from "react";
import { matchRoute } from "tesselane/router";

const NAVIGATE_EVENT = "tesselane:navigate";

export function isServerRenderedPath(
  pathname: string
): boolean {
  const element = document.getElementById(
    "tesselane-server-routes"
  );

  if (!element) return false;

  try {
    const manifest: unknown = JSON.parse(
      element.textContent ?? "{}"
    );

    if (
      typeof manifest !== "object" ||
      manifest === null ||
      !("files" in manifest) ||
      !("routeExtensions" in manifest) ||
      !Array.isArray(manifest.files) ||
      !Array.isArray(manifest.routeExtensions) ||
      !manifest.files.every(
        (file) => typeof file === "string"
      ) ||
      !manifest.routeExtensions.every(
        (extension) => typeof extension === "string"
      )
    ) {
      return false;
    }

    const definitions = Object.fromEntries(
      manifest.files.map((file) => [
        file,
        { default: null },
      ])
    );

    return matchRoute(
      definitions,
      pathname,
      {
        routeExtensions:
          manifest.routeExtensions,
      }
    ) !== null;
  } catch {
    return false;
  }
}

/**
 * SPA data navigation is enabled only inside a document that the
 * server rendered. SSG and client-only documents keep navigating to
 * SSR routes with a normal document load.
 */
export function isSsrDocument(): boolean {
  return (
    document
      .getElementById("root")
      ?.hasAttribute("data-tsl-ssr") ?? false
  );
}

function isStaticDocumentPath(pathname: string): boolean {
  const element = document.getElementById("tesselane-document-routes");
  if (!element) return false;
  try {
    const manifest = JSON.parse(element.textContent ?? "{}");
    if (Array.isArray(manifest.paths)) {
      return manifest.paths.includes(pathname.replace(/\/+$/, "") || "/");
    }
    // Dev matches all page files so an explicit hydrated route can shadow a
    // dynamic document route, just as it does on a direct request.
    const definitions = Object.fromEntries(manifest.files.map((file: string) => [file, { default: null }]));
    const match = matchRoute(definitions, pathname, { routeExtensions: manifest.routeExtensions });
    return match !== null && manifest.documents.includes(match.file);
  } catch {
    return false;
  }
}

function isClientNavigablePath(
  pathname: string
): boolean {
  if (isStaticDocumentPath(pathname)) return false;
  if (isServerRenderedPath(pathname)) {
    return isSsrDocument();
  }

  const element = document.getElementById(
    "tesselane-static-paths"
  );

  if (!element) return true;

  try {
    const paths: unknown = JSON.parse(
      element.textContent ?? "[]"
    );

    return (
      Array.isArray(paths) &&
      paths.includes(pathname.replace(/\/+$/, "") || "/")
    );
  } catch {
    return false;
  }
}

export function getLocationSnapshot() {
  return (
    window.location.pathname +
    window.location.search +
    window.location.hash
  );
}

export function subscribeToNavigation(
  callback: () => void
) {
  window.addEventListener("popstate", callback);
  window.addEventListener(NAVIGATE_EVENT, callback);

  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener(NAVIGATE_EVENT, callback);
  };
}

export interface NavigateOptions {
  /** Replace the current history entry instead of adding one. */
  replace?: boolean;
}

export function navigate(
  to: string,
  { replace = false }: NavigateOptions = {}
) {
  const url = new URL(to, window.location.href);

  if (
    url.origin !== window.location.origin ||
    !isClientNavigablePath(url.pathname)
  ) {
    if (replace && url.origin === window.location.origin) {
      window.location.replace(url.href);
    } else {
      window.location.assign(url.href);
    }
    return;
  }

  if (url.href === window.location.href) return;

  if (replace) {
    window.history.replaceState(null, "", url.href);
  } else {
    window.history.pushState(null, "", url.href);
  }

  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

type TesselaneLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> & {
  to: string;
};

interface ClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * The URL a click on a link navigates to inside the app, or undefined
 * when the browser should handle it (modifier keys, another button, a
 * new browsing context, a download, another origin, or an anchor in the
 * current page).
 */
function clientNavigationUrl(
  event: ClickLike,
  href: string,
  target: string | null | undefined,
  download: boolean
): URL | undefined {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    (target && target !== "_self") ||
    download
  ) {
    return;
  }

  const url = new URL(href, window.location.href);

  if (url.origin !== window.location.origin) {
    return;
  }

  if (
    url.pathname === window.location.pathname &&
    url.search === window.location.search &&
    url.hash
  ) {
    return;
  }

  return url;
}

/**
 * TESSELANE DOM links (`a.ui-link`) are plain anchors in the HTML. Inside
 * a router app, a primary click on one navigates like `Link`; the anchor
 * keeps working without JavaScript.
 */
export function handleTesselaneLinkClick(event: globalThis.MouseEvent) {
  const anchor = (event.target as Element | null)?.closest?.("a.ui-link");

  if (!anchor?.hasAttribute("href")) return;

  const url = clientNavigationUrl(
    event,
    anchor.getAttribute("href") ?? "",
    anchor.getAttribute("target"),
    anchor.hasAttribute("download")
  );

  if (!url) return;

  event.preventDefault();
  navigate(url.href);
}

export function Link({
  to,
  onClick,
  target,
  ...props
}: TesselaneLinkProps) {
  function handleClick(
    event: MouseEvent<HTMLAnchorElement>
  ) {
    onClick?.(event);

    const url = clientNavigationUrl(
      event,
      to,
      target,
      event.currentTarget.hasAttribute("download")
    );

    if (!url) return;

    event.preventDefault();
    navigate(url.href);
  }

  return (
    <a
      {...props}
      href={to}
      target={target}
      onClick={handleClick}
    />
  );
}
