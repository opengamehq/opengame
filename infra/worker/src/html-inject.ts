const ENCODER = new TextEncoder();
const LT_BYTE = new Uint8Array([0x3c]);

const State = {
  Seek: 0,
  Lt: 1,
  LtBang: 2,
  LtBangDash: 3,
  CommentStart: 4,
  CommentStartDash: 5,
  Comment: 6,
  CommentEndBang: 7,
  Decl: 8,
  Done: 9,
} as const;
type StateValue = (typeof State)[keyof typeof State];

function isAsciiLetter(byte: number): boolean {
  return (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);
}

/**
 * Stream an HTML response while injecting `injection` right before the first
 * element start tag (`<[A-Za-z]`), preserving any leading `<!doctype html>`,
 * comments, or processing instructions of arbitrary length in O(1) memory.
 *
 * Unlike `HTMLRewriter().on("*", ...)`, this never invokes a JS callback per
 * element and passes every remaining chunk straight through without parsing,
 * preventing Cloudflare Worker CPU exhaustion and mid-body truncation on large
 * single-file HTML/SVG games.
 */
export function injectBeforeFirstElement(response: Response, injection: string): Response {
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  if (!response.body) {
    return new Response(null, { status: response.status, headers });
  }

  return new Response(injected(response.body, ENCODER.encode(injection)), { status: response.status, headers });
}

/** The page with `injectionBytes` in its place, enqueued as that same array, in one piece,
 * which is how gzip-page.ts knows it from the page's own bytes. */
export function injected(body: ReadableStream<Uint8Array>, injectionBytes: Uint8Array): ReadableStream<Uint8Array> {
  let state: StateValue = State.Seek;
  let dashCount = 0;

  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (state === State.Done || chunk.length === 0) {
          if (chunk.length > 0) controller.enqueue(chunk);
          return;
        }

        // If the previous chunk ended with '<', we held that single byte back.
        let heldLt = state === State.Lt;

        for (let i = 0; i < chunk.length; i++) {
          const byte = chunk[i]!;

          if (state === State.Seek) {
            if (byte === 0x3c /* '<' */) {
              state = State.Lt;
            }
            continue;
          }

          if (state === State.Lt) {
            if (isAsciiLetter(byte)) {
              if (heldLt) {
                // '<' was the last byte of the previous chunk (i === 0).
                controller.enqueue(injectionBytes);
                controller.enqueue(LT_BYTE);
                controller.enqueue(chunk);
              } else {
                // '<' is at chunk[i - 1].
                if (i > 1) controller.enqueue(chunk.subarray(0, i - 1));
                controller.enqueue(injectionBytes);
                controller.enqueue(chunk.subarray(i - 1));
              }
              state = State.Done;
              return;
            }

            if (heldLt) {
              controller.enqueue(LT_BYTE);
              heldLt = false;
            }

            if (byte === 0x21 /* '!' */) {
              state = State.LtBang;
            } else if (byte === 0x3f /* '?' */) {
              state = State.Decl;
            } else if (byte === 0x3c /* '<' */) {
              state = State.Lt;
            } else {
              state = State.Seek;
            }
            continue;
          }

          if (state === State.LtBang) {
            if (byte === 0x2d /* '-' */) {
              state = State.LtBangDash;
            } else if (byte === 0x3e /* '>' */) {
              state = State.Seek;
            } else {
              state = State.Decl;
            }
            continue;
          }

          if (state === State.LtBangDash) {
            if (byte === 0x2d /* '-' */) {
              state = State.CommentStart;
              dashCount = 0;
            } else if (byte === 0x3e /* '>' */) {
              state = State.Seek;
            } else {
              state = State.Decl;
            }
            continue;
          }

          if (state === State.CommentStart) {
            if (byte === 0x3e /* '>' */) {
              // Abruptly closed comment: <!-->
              state = State.Seek;
            } else if (byte === 0x2d /* '-' */) {
              state = State.CommentStartDash;
            } else {
              state = State.Comment;
              dashCount = 0;
            }
            continue;
          }

          if (state === State.CommentStartDash) {
            if (byte === 0x3e /* '>' */) {
              // Abruptly closed comment: <!--->
              state = State.Seek;
            } else if (byte === 0x2d /* '-' */) {
              state = State.Comment;
              dashCount = 2;
            } else {
              state = State.Comment;
              dashCount = 0;
            }
            continue;
          }

          if (state === State.Comment) {
            if (byte === 0x2d /* '-' */) {
              if (dashCount < 2) dashCount++;
            } else if (byte === 0x3e /* '>' */ && dashCount === 2) {
              state = State.Seek;
              dashCount = 0;
            } else if (byte === 0x21 /* '!' */ && dashCount === 2) {
              state = State.CommentEndBang;
              dashCount = 0;
            } else {
              dashCount = 0;
            }
            continue;
          }

          if (state === State.CommentEndBang) {
            if (byte === 0x3e /* '>' */) {
              // HTML5 comment end bang: --!>
              state = State.Seek;
            } else if (byte === 0x2d /* '-' */) {
              state = State.Comment;
              dashCount = 1;
            } else {
              state = State.Comment;
              dashCount = 0;
            }
            continue;
          }

          if (state === State.Decl) {
            if (byte === 0x3e /* '>' */) {
              state = State.Seek;
            }
          }
        }

        // Did not reach an element start tag in this chunk; stream it out now.
        // If we ended on '<', hold only that final byte for the next chunk.
        if (state === State.Lt) {
          if (chunk.length > 1) controller.enqueue(chunk.subarray(0, chunk.length - 1));
        } else {
          controller.enqueue(chunk);
        }
      },
      flush(controller) {
        if (state === State.Lt) {
          controller.enqueue(LT_BYTE);
        }
      },
    }),
  );
}
