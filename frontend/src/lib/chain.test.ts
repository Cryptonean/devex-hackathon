import { describe, expect, it } from "vitest";

import { checkDeployment, DEPLOYED_POLICY_ID } from "./chain";

describe("deployment check", () => {
  it("checkDeployment flags a different policy id", () => {
    expect(DEPLOYED_POLICY_ID).toBe("41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6");
    expect(checkDeployment({ policyId: DEPLOYED_POLICY_ID })).toBeNull();
    expect(checkDeployment({ policyId: "00".repeat(28) })).toMatch(/not the one deployed on preprod/);
  });
});
