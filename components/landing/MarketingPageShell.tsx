import type { ReactNode } from "react"
import { SiteChrome } from "@/features/elora-home/SiteChrome"
import { CinematicHero, type HeroEffect } from "./hero/CinematicHero"
import { FinalCTASection } from "./FinalCTASection"

interface MarketingPageShellProps {
  eyebrow: string
  title: string
  description: string
  children: ReactNode
  /**
   * Public path of the page's hero still, e.g. `/heroes/about.png`. Optional:
   * without one (or if the file is missing) the hero falls back to its
   * navy-green art.
   */
  heroImage?: string
  /** `object-position` for the still when its subject is not right of centre. */
  heroImageFocus?: string
  /** Pointer-driven treatment of the still. See `CinematicHero`. */
  heroEffect?: HeroEffect
  /** The page's interactive moment, rendered inside the hero. */
  heroFeature?: ReactNode
  /** Where `heroFeature` sits on wide screens. Always below the copy on phones. */
  heroFeaturePlacement?: "below" | "aside"
}

/**
 * The shell every public marketing page renders inside.
 *
 * The navigation bar and footer come from `SiteChrome`, which is the same
 * chrome the homepage uses. Previously this file pulled in `LandingNavbar` and
 * the landing `Footer`, so the site had two different headers and two different
 * footers depending on which page you landed on — including a legal disclaimer
 * that only appeared on some of them.
 *
 * `SiteChrome` also supplies the `<main>` landmark, the skip link and the
 * animation gate, so none of that is repeated here.
 *
 * The hero is `CinematicHero`: one full-bleed still per page with a page-specific
 * interactive moment. `eyebrow`, `title` and `description` are all a page has
 * to pass; the `hero*` props opt into the image and the interaction.
 */
export function MarketingPageShell({
  eyebrow,
  title,
  description,
  children,
  heroImage,
  heroImageFocus,
  heroEffect,
  heroFeature,
  heroFeaturePlacement,
}: MarketingPageShellProps) {
  return (
    // `navTone="dark"`: these pages open on a dark cinematic hero, so the
    // transparent nav needs light links until it condenses.
    <SiteChrome navTone="dark">
      <CinematicHero
        eyebrow={eyebrow}
        title={title}
        description={description}
        image={heroImage}
        imageFocus={heroImageFocus}
        effect={heroEffect}
        placement={heroFeaturePlacement}
      >
        {heroFeature}
      </CinematicHero>
      {children}
      <FinalCTASection />
    </SiteChrome>
  )
}
