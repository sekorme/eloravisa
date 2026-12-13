import { beforeEach, describe, expect, it, vi } from "vitest"
import { practiceOrder, MAX_REVISION_LENGTH } from "../lib/interviewCoaching"
import { reviewInterviewAnswer } from "./interviewSessions"

const mocks = vi.hoisted(() => ({
  verify: vi.fn(), limit: vi.fn(), owner: vi.fn(), session: vi.fn(), generate: vi.fn(),
}))

vi.mock("@/lib/actionAuth", () => ({ verifyActionUser: mocks.verify }))
vi.mock("@/lib/ratelimit", () => ({ checkRateLimit: mocks.limit }))
vi.mock("@/firebase/admin", () => ({ db: { collection: () => ({ doc: mocks.owner }) } }))
vi.mock("@/lib/billing/plans", () => import("../lib/billing/plans"))
vi.mock("@/lib/family", () => import("../lib/family"))
vi.mock("@/lib/languageFairness", () => import("../lib/languageFairness"))
vi.mock("@/lib/interviewCoaching", () => import("../lib/interviewCoaching"))
vi.mock("@/utils/documentConfig", () => ({ getRequiredDocuments: () => [] }))
vi.mock("@google/generative-ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("@google/generative-ai")>(),
  GoogleGenerativeAI: class {
    getGenerativeModel() { return { generateContent: mocks.generate } }
  },
}))

const questions = [
  { question: "Where are you studying?", answer: "At my university.", rating: 4 },
  { question: "Who pays?", answer: "My family.", rating: 2 },
]
const draft = "My uncle will cover my tuition."
const review = { rating: 4, comparison: "You named your sponsor.", nextStep: "Explain who covers housing." }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.verify.mockResolvedValue({ uid: "owner" })
  mocks.limit.mockResolvedValue({ success: true })
  mocks.owner.mockReturnValue({
    get: async () => ({ data: () => ({ activeMemberId: "child" }) }),
    collection: () => ({ doc: mocks.session }),
  })
  mocks.session.mockReturnValue({
    get: async () => ({ data: () => ({ memberId: "child", feedback: { questions } }) }),
  })
  mocks.generate.mockResolvedValue({ response: { text: () => JSON.stringify(review) } })
})

describe("interview coaching", () => {
  it("prioritizes the weakest answer and compares against its saved index without changing the original", async () => {
    const [first] = practiceOrder(questions)
    expect(first.index).toBe(1)
    const result = await reviewInterviewAnswer("token", "session", first.index, draft)
    expect(result).toEqual({ success: true, review })
    expect(mocks.owner).toHaveBeenCalledWith("owner")
    expect(mocks.session).toHaveBeenCalledWith("session")
    expect(JSON.parse(mocks.generate.mock.calls[0][0])).toEqual({
      question: "Who pays?", originalAnswerSummary: "My family.", originalRating: 2, revision: draft,
    })
    expect(questions[1].rating).toBe(2)
  })

  it.each([
    ["bad/path", 1, draft], ["session", -1, draft], ["session", 0.5, draft],
    ["session", 2, draft], ["session", 1, "  "], ["session", 1, "x".repeat(MAX_REVISION_LENGTH + 1)],
  ])("rejects invalid input for %s, question %i", async (session, index, answer) => {
    expect((await reviewInterviewAnswer("token", session, index, answer)).success).toBe(false)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it("checks authentication and rate limits before reading history", async () => {
    mocks.verify.mockResolvedValueOnce(null)
    expect((await reviewInterviewAnswer("", "session", 1, draft)).success).toBe(false)
    mocks.limit.mockResolvedValueOnce({ success: false })
    expect((await reviewInterviewAnswer("token", "session", 1, draft)).success).toBe(false)
    expect(mocks.limit).toHaveBeenCalledWith("aiGeneration", "owner")
    expect(mocks.owner).not.toHaveBeenCalled()
  })

  it("rejects a different family member's session", async () => {
    mocks.session.mockReturnValue({ get: async () => ({ data: () => ({ memberId: "other", feedback: { questions } }) }) })
    expect((await reviewInterviewAnswer("token", "session", 1, draft)).success).toBe(false)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it.each(["invalid JSON", "{}", JSON.stringify({ ...review, rating: 6 }), JSON.stringify({ ...review, nextStep: "  " })])(
    "never displays a malformed AI review as a score", async (text) => {
      mocks.generate.mockResolvedValue({ response: { text: () => text } })
      expect((await reviewInterviewAnswer("token", "session", 1, draft)).success).toBe(false)
    })
})
