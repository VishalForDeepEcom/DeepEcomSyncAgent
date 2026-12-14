import "dotenv/config";
import { createActor, toPromise } from "xstate";
import { AgentMachine } from "./machine";

const agent = createActor(AgentMachine);
agent.start();

const results: any[] = await toPromise(agent);
const failed = results.filter((r) => r.status === "failed").length;
console.log(`[agent] finished: ${results.length - failed} done, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
