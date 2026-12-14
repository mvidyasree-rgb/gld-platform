/**
 * Provider-neutral signal that an AnswerGenerator ran but could not produce a usable
 * answer (e.g. the model declined, was truncated, or returned nothing). aiAnswer
 * catches this and recommends open_matter. Infrastructure failures (network, auth,
 * bugs) should NOT use this type, so they still surface as errors.
 */
export class AnswerUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AnswerUnavailableError";
  }
}
