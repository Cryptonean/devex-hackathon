import {
  type BuiltTx,
  guard,
  mint,
  type NativeScript,
  type NetworkInput,
  output,
  resolveNativeScriptHash,
  stringToHex,
  TxBuilder,
  type TxWallet,
  type IFetcher,
  type ISubmitter,
} from "@meshsdk/core";

// A test stablecoin for devnet and preprod demos: a native-script token that
// only its issuer's key can mint. Not a real stablecoin.

export const TEST_STABLE_NAME = stringToHex("tUSD");

export function testStablePolicy(issuerKeyHash: string): { script: NativeScript; policyId: string } {
  const script: NativeScript = { type: "sig", keyHash: issuerKeyHash };
  return { script, policyId: resolveNativeScriptHash(script) };
}

/** The issuer mints `amount` test stablecoin to `to`. */
export async function mintTestStable(input: {
  provider: IFetcher & ISubmitter;
  network: NetworkInput;
  issuer: TxWallet;
  issuerKeyHash: string;
  to: string;
  amount: bigint;
}): Promise<BuiltTx> {
  const { script, policyId } = testStablePolicy(input.issuerKeyHash);
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  return builder.build(
    [
      mint.native({ script, assets: { [TEST_STABLE_NAME]: input.amount } }),
      output({ address: input.to, value: { [policyId + TEST_STABLE_NAME]: input.amount } }),
      guard.pubKey({ keyHash: input.issuerKeyHash }),
    ],
    { payer: input.issuer },
  );
}
