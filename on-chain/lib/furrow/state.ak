use aiken/crypto.{Signature, VerificationKey, VerificationKeyHash}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}
use furrow/committee.{Vote}

/// Datum of the contracts-library Settings UTxO this protocol reads. Settings
/// requires a one-field constructor, so everything sits inside `params`.
pub type FurrowSettings {
  params: Params,
}

pub type Params {
  paused: Bool,
  /// Protocol fee per seed bag, paid in the stable token at registration.
  fee_per_bag: Int,
  fee_address: Address,
  stable_policy: PolicyId,
  stable_name: AssetName,
  /// Keys of the verifier committee, which checks claims and signs weather
  /// readings. A vote's `member` indexes this list.
  verifiers: List<VerificationKey>,
  /// How many members must sign a claim or a weather reading.
  quorum: Int,
}

/// One seed batch. Held in the UTxO that carries the batch token.
pub type BatchDatum {
  company: VerificationKeyHash,
  /// Merkle root over the one-time public keys printed (as codes) in the bags.
  codes_root: ByteArray,
  bag_count: Int,
  /// One bit per bag: set once that bag has activated cover.
  used: ByteArray,
  stable_policy: PolicyId,
  stable_name: AssetName,
  payout_per_bag: Int,
  /// Part of a payout paid at once; the rest goes to vesting.
  upfront_per_bag: Int,
  vest_ms: Int,
  /// Last moment a bag of this batch can activate cover (POSIX ms).
  sell_by: Int,
  /// Germination claims open and close this long after activation.
  claim_from_ms: Int,
  claim_until_ms: Int,
}

/// One activated bag: the inline datum of the UTxO that holds the bag's cover
/// token in the farmer's CIP-113 wallet.
pub type CoverDatum {
  batch: AssetName,
  index: Int,
  farmer: VerificationKeyHash,
  activated_at: Int,
  /// Last moment this cover can be claimed (POSIX ms). After it, the farmer
  /// can burn the cover and take back its ada.
  claim_until: Int,
}

pub type Datum {
  Batch(BatchDatum)
}

pub type MintRedeemer {
  /// Create a batch. `seed` is a spent UTxO that makes the batch name unique.
  RegisterBatch { seed: OutputReference }
  /// Mint or burn while a batch holding token `name` is spent; that spend
  /// decides exactly what is minted.
  UseToken { name: AssetName }
}

pub type SpendRedeemer {
  Activate {
    index: Int,
    /// Public half of the bag's one-time key.
    bag_key: VerificationKey,
    /// Sibling hashes from the bag's leaf up to `codes_root`.
    proof: List<ByteArray>,
    farmer: VerificationKeyHash,
    /// The bag key's signature over batch name ‖ farmer key hash.
    signature: Signature,
  }
  /// Pay a claim on bag `index` from the batch deposit.
  Pay {
    index: Int,
    /// Hash of the claim evidence (photos, model, rainfall), 32 bytes.
    evidence: ByteArray,
    /// Last moment the votes can be used (POSIX ms).
    valid_until: Int,
    /// At least `quorum` committee members, in ascending order, each signing
    /// `committee.claim_message` for this cover, evidence and valid_until.
    votes: List<Vote>,
  }
  CloseBatch
}

/// Redeemer of the withdraw handler. Covers are CIP-113 programmable tokens,
/// and this script is their minting, transfer and third-party logic: the
/// CIP-113 core runs it whenever a cover is minted, burned or spent.
pub type CoverLogic {
  /// Insert the cover token into the CIP-113 registry. Done once.
  RegisterCovers
  /// A batch spent in the same transaction (Activate or Pay) decides
  /// exactly what happens to covers.
  FollowBatch
  /// After the claim window, the farmer burns an unclaimed cover.
  ExpireCover
}
