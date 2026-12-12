import Link from "next/link"
import { ArrowLeft } from "lucide-react"

/**
 * The destination card on a requirement guide's hero: country and visa type,
 * with the entry's own processing time and validity when it has them, and
 * links to the other published guides for the same country.
 *
 * A server component — it is all links, so it ships no JavaScript.
 */
export function DestinationTag({
  country,
  visaType,
  processingTime,
  validity,
  siblings,
}: {
  country: string
  visaType: string
  processingTime?: string
  validity?: string
  siblings: { slug: string; visaType: string }[]
}) {
  return (
    <aside className="ch-feature ch-panel ch-tag" aria-label={`${country} ${visaType.toLowerCase()} visa at a glance`}>
      <p className="ch-feature-label" style={{ margin: 0 }}>Destination</p>
      <p className="ch-tag-country">{country}</p>
      <p className="ch-tag-type">{visaType} visa</p>
      {processingTime || validity ? (
        <dl>
          {processingTime ? <div><dt>Processing time</dt><dd>{processingTime}</dd></div> : null}
          {validity ? <div><dt>Visa validity</dt><dd>{validity}</dd></div> : null}
        </dl>
      ) : null}
      <div className="ch-tag-links">
        {siblings.length > 0 ? <span>Also for {country}:</span> : null}
        {siblings.map((sibling) => (
          <Link key={sibling.slug} className="ch-link" href={`/visa-requirements/${sibling.slug}`}>{sibling.visaType} visa</Link>
        ))}
        <Link className="ch-link" href="/visa-requirements">
          <ArrowLeft size={14} aria-hidden="true" />
          All destinations
        </Link>
      </div>
    </aside>
  )
}
