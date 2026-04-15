import { fullSync } from "@/lib/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function POST() {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of fullSync()) {
          const data = JSON.stringify(event);
          controller.enqueue(encoder.encode(`data: ${data}\n\n`));
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (e) {
        const errEvent = JSON.stringify({
          phase: "done",
          current: 0,
          total: 0,
          message: `Error: ${String(e)}`,
        });
        controller.enqueue(encoder.encode(`data: ${errEvent}\n\n`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
