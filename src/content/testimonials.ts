export type Testimonial = {
  name: string
  handle?: string
  text: string
  isoDate: string
  source: "X" | "Bluesky" | "Threads" | "App Store" | "Google Play"
  url: string
}

export const TESTIMONIALS: readonly Testimonial[] = []
