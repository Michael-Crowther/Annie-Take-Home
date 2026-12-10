import { z } from "zod";
import { procedure, router } from "./init";

export const appRouter = router({
  hello: procedure.input(z.object({ text: z.string() })).query(({ input }) => {
    return { greeting: `Hello ${input.text}` };
  }),
});

export type AppRouter = typeof appRouter;
