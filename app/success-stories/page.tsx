import type { Metadata } from "next"
import Link from "next/link"
import { Body, Eyebrow, Heading, Shell } from "@/features/elora-home/components/Primitives"
import { MarketingPageShell } from "@/components/landing/MarketingPageShell"
import { Testimonial } from "@/components/landing/Testimonial"
import { TrustSection } from "@/components/landing/TrustSection"
import { getApprovedTestimonials } from "@/lib/testimonials"
import { StoryTicker } from "@/components/landing/hero/StoryTicker"

// Approved applicant stories change rarely; refresh hourly.
export const revalidate = 3600

export const metadata: Metadata = {
  title: "Success Stories",
  description: "Read verified stories from applicants who used Elora Visa to prepare more clearly and confidently.",
}

export default async function SuccessStoriesPage() {
  const stories = await getApprovedTestimonials().catch(() => [])
  return (
    <MarketingPageShell
      eyebrow="Applicant experiences"
      title="Stories from applicants who prepared with Elora."
      description="Learn how applicants used Elora Visa tools to organize their documents, understand the process and prepare with greater confidence."
      heroImage="/heroes/success-stories.png"
      heroFeature={stories.length > 0 ? <StoryTicker stories={stories} /> : undefined}
      heroFeaturePlacement="aside"
    >
      {stories.length > 0 && (
        // Same scene, type and card styles as the homepage "Voices" section,
        // so published stories sit on the brand green/white palette.
        <section className="eh-scene" style={{ background: "var(--eh-bg-tint)" }} aria-labelledby="published-stories-title">
          <Shell>
            <header style={{ maxWidth: "44rem" }}>
              <Eyebrow>Published stories</Eyebrow>
              <div className="mt-4" id="published-stories-title">
                <Heading lines={["From applicants", "who got their visa."]} accent="their visa." size="md" />
              </div>
              <Body className="mt-6">Shared by applicants after an approval and reviewed by our team before publishing. First names only.</Body>
            </header>
            <ul className="eh-testimonials">
              {stories.map((s) => (
                <li key={s.id} className="eh-reveal eh-testimonial">
                  <blockquote>
                    <p>&ldquo;{s.testimonial}&rdquo;</p>
                  </blockquote>
                  <footer className="eh-testimonial-foot">
                    <span>
                      <b>{s.displayName}</b>
                      {(s.destination || s.visaType) && (
                        <em>{[s.destination, s.visaType && `${s.visaType.toLowerCase()} visa`].filter(Boolean).join(" · ")}</em>
                      )}
                    </span>
                  </footer>
                </li>
              ))}
            </ul>
            <div className="mt-10">
              <Link href="/dashboard/outcome" className="eh-btn eh-btn-secondary">Share your story</Link>
            </div>
          </Shell>
        </section>
      )}
      <Testimonial />
      <TrustSection />
    </MarketingPageShell>
  )
}
