/**
 * Sends the visitor from a hero control to the part of the page it refers to,
 * and marks that element so it is obvious where they landed.
 *
 * The mark is a data attribute styled in `cinematic-hero.css`, not React
 * state, because the targets are spread across server components and
 * unrelated client components that have no shared owner. Only one element is
 * marked at a time.
 */
export function spotlight(id: string, focusTarget?: HTMLElement | null): boolean {
  const element = document.getElementById(id)
  if (!element) return false

  document.querySelectorAll("[data-ch-spotlight]").forEach((node) => node.removeAttribute("data-ch-spotlight"))
  element.setAttribute("data-ch-spotlight", "true")

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  element.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" })

  // Move focus with the scroll, so a keyboard user's next Tab continues from
  // the destination instead of from the hero they just left.
  const target = focusTarget ?? element
  if (target === element && !element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1")
  target.focus({ preventScroll: true })
  return true
}
