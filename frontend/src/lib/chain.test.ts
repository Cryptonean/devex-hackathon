import { describe, expect, it } from "vitest";

import { checkDeployment, DEPLOYED_POLICY_ID } from "./chain";

describe("deployment check", () => {
  it("checkDeployment flags a different policy id", () => {
    expect(DEPLOYED_POLICY_ID).toBe("f762c8325aa4ef5ead343aa3d401c0d5e186c6e1e0f0c5cdd90b48b5");
    expect(checkDeployment({ policyId: DEPLOYED_POLICY_ID })).toBeNull();
    expect(checkDeployment({ policyId: "00".repeat(28) })).toMatch(/not the one deployed on preprod/);
  });
});
