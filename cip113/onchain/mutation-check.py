# Mutation check: remove one rule at a time and confirm some test fails.
# It edits the sources in place, so run it from a copy of on-chain/:
#   cp -R on-chain /tmp/furrow-mut && cd /tmp/furrow-mut && python3 <path>/mutation-check.py
import json, re, subprocess
V='validators/furrow.ak'; C='lib/furrow/codes.ak'; K='lib/furrow/committee.ak'
def run():
    o = subprocess.run(['aiken','check'], capture_output=True, text=True).stdout
    if '"modules"' not in o: return 'DID NOT COMPILE'
    d = json.loads(o[o.index('{'):])
    return [t['title'] for m in d['modules'] for t in m['tests'] if t['status'] != 'pass']
cut = open(V).read().index('// --------------------------------- TESTS')
# (file, unique snippet to replace, replacement, name)
M = [
 (V,'    !params.paused,\n    list.any(tx.inputs, fn(input) { input.output_reference == seed }),','    list.any(tx.inputs, fn(input) { input.output_reference == seed }),','register: not paused'),
 (V,'list.any(tx.inputs, fn(input) { input.output_reference == seed })','True','register: seed spent'),
 (V,'only_minted(tx, policy_id, name, 1)','True','register: one token'),
 (V,'    out.address == address.from_script(policy_id),','    True,','register: at script'),
 (V,'    out.reference_script == None,','    True,','register: no ref script'),
 (V,'    list.has(tx.extra_signatories, batch.company),\n    // A batch','    // A batch','register: company signs'),
 (V,'interval.is_entirely_before(tx.validity_range, batch.sell_by)','True','register: before sell_by'),
 (V,'>= batch.payout_per_bag * batch.bag_count','>= 0','register: deposit'),
 (V,'paid_to(tx.outputs, params, policy_id) >= params.fee_per_bag * batch.bag_count','True','register: fee'),
 (V,'output.address == params.fee_address && ','','fee: address'),
 (V,'RE: && output\\.datum == InlineDatum\\(\\s*tag,?\\s*\\)','','fee: tagged'),
 (V,'batch.bag_count > 0 && ','','terms: bags > 0'),
 (V,' && batch.bag_count <= max_bags','','terms: <= 4096'),
 (V,'RE:batch\\.used == builtin\\.replicate_byte\\([^\\n]*\\n?[^\\n]*?\\),','True,','terms: empty bitmap'),
 (V,'batch.stable_policy == params.stable_policy,','True,','terms: stable policy'),
 (V,'batch.stable_name == params.stable_name,','True,','terms: stable name'),
 (V,'batch.payout_per_bag > 0,','True,','terms: payout > 0'),
 (V,'batch.upfront_per_bag >= 0 && ','','terms: upfront >= 0'),
 (V,' && batch.upfront_per_bag <= batch.payout_per_bag','','terms: upfront <= payout'),
 (V,'batch.vest_ms > 0,','True,','terms: vest > 0'),
 (V,'batch.claim_from_ms >= 0 && ','','terms: claim_from >= 0'),
 (V,' && batch.claim_from_ms < batch.claim_until_ms','','terms: window'),
 (V,'expect [Pair(own_token, 1)] =','expect [Pair(own_token, _), ..] =','spend: one token'),
 # activate
 (V,'    !params.paused,\n    index >= 0','    index >= 0','activate: not paused'),
 (V,'index >= 0 && index < batch.bag_count','True','activate: index range'),
 (V,'    to - from <= max_validity_ms,\n    to <= batch.sell_by,','    to <= batch.sell_by,','activate: 1h'),
 (V,'    to <= batch.sell_by,','    True,','activate: before sell_by'),
 (V,'!builtin.read_bit(batch.used, index)','True','activate: unused'),
 (V,'in_tree(batch.codes_root, bag_key, index, proof)','True','activate: merkle'),
 (V,'builtin.length_of_bytearray(farmer) == 28','True','activate: farmer 28'),
 (V,'RE:builtin\\.append_bytearray\\(\\s*policy_id,\\s*builtin\\.append_bytearray\\(batch_name, farmer\\),\\s*\\)','builtin.append_bytearray(batch_name, farmer)','activate: policy in msg'),
 (V,'RE:verify_ed25519_signature\\(\\s*bag_key,[\\s\\S]*?signature,\\s*\\)','True','activate: signature'),
 (V,'    batch_out.value == own.value,','    True,','activate: value kept'),
 (V,'batch_out.datum == InlineDatum(next)','True','activate: datum'),
 (V,'RE:cover_out\\.address == Address \\{[\\s\\S]*?\\},','True,','activate: cover in farmer CIP-113 wallet'),
 (V,'cover_out.datum == InlineDatum(covered)','True','activate: cover datum'),
 (V,'claim_until: to + batch.claim_until_ms','claim_until: to + batch.claim_until_ms + 1','activate: cover deadline'),
 (V,'cover_out.reference_script == None','True','activate: cover no ref'),
 (V,'list.length(assets.flatten(cover_out.value)) == 2','True','activate: cover clean'),
 (V,'only_minted(tx, covers, cover, 1)','True','activate: mint cover'),
 # pay
 (V,'from >= covered.activated_at + batch.claim_from_ms','True','pay: claims open'),
 (V,'to <= covered.claim_until','True','pay: window end'),
 (V,'to <= valid_until','True','pay: verdict expiry'),
 (V,'    to - from <= max_validity_ms,\n    approved(','    approved(','pay: 1h'),
 (V,'RE:approved\\(\\s*params\\.verifiers,[\\s\\S]*?votes,\\s*\\)','True','pay: committee votes'),
 (V,'params.verifiers,','testkit.params().verifiers,','pay: committee keys from Settings'),
 (V,'params.quorum,','2,','pay: quorum from Settings'),
 (V,'claim_message(policy_id, cover, evidence, valid_until)','claim_message(#"", cover, evidence, valid_until)','pay: policy in claim'),
 (V,'claim_message(policy_id, cover, evidence, valid_until)','claim_message(policy_id, #"", evidence, valid_until)','pay: cover in claim'),
 (V,'claim_message(policy_id, cover, evidence, valid_until)','claim_message(policy_id, cover, #"", valid_until)','pay: evidence in claim'),
 (V,'claim_message(policy_id, cover, evidence, valid_until)','claim_message(policy_id, cover, evidence, 0)','pay: deadline in claim'),
 (V,'RE:batch_out\\.value == assets\\.add\\([\\s\\S]*?-batch\\.payout_per_bag,\\s*\\),','True,','pay: batch value'),
 (V,'batch_out.datum == own.datum','True','pay: batch datum'),
 (V,'RE:(pay[\\s\\S]*?)batch_out\\.address == own\\.address,','\\1True,','pay: batch address'),
 (V,'RE:(pay[\\s\\S]*?)batch_out\\.reference_script == None,','\\1True,','pay: batch no ref'),
 (V,'vested == 0 || ','False || ','pay: vesting output'),
 (V,'output.address == address.from_script(vesting_hash),','True,','vest: address'),
 (V,'output.datum == InlineDatum(terms),','True,','vest: datum'),
 (V,'stable(output.value) == vested,','True,','vest: amount'),
 (V,'list.length(assets.flatten(output.value)) == 2,','True,','vest: clean'),
 (V,'locker: address.VerificationKey(batch.company)','locker: address.VerificationKey(covered.farmer)','vest: locker'),
 (V,'start_time: to,','start_time: from,','vest: start'),
 (V,'recovery_time: to + batch.vest_ms + recovery_ms','recovery_time: to + batch.vest_ms + 1','vest: recovery'),
 (V,'only_minted(tx, covers, cover, -1)','True','pay: burn cover'),
 (V,'RE:(output\\.datum == InlineDatum\\(terms\\),\\s*)output\\.reference_script == None,','\\1True,','vest: no ref script'),
 (V,'to_farmer >= batch.upfront_per_bag','True','pay: upfront'),
 (V,') && output.datum == InlineDatum(tag) {',') {','pay: upfront tagged'),
 (V,'ada_to_farmer >= assets.lovelace_of(cover_in.output.value)','True','pay: cover ada back'),
 (V,'RE:!list\\.any\\(\\s*tx\\.inputs,\\s*fn\\(input\\) \\{\\s*input\\.output\\.address\\.payment_credential == Script\\(vesting_hash\\)\\s*\\},\\s*\\),','True,','pay: no vesting input'),
 # close
 (V,'          list.has(tx.extra_signatories, batch.company),\n          interval','          interval','close: company'),
 (V,'RE:interval\\.is_entirely_after\\(\\s*tx\\.validity_range,\\s*batch\\.sell_by \\+ batch\\.claim_until_ms,\\s*\\)','True','close: after windows'),
 (V,'only_minted(tx, policy_id, own_token, -1),\n          // Closing','True,\n          // Closing','close: burn'),
 # cover
 (V,'list.has(tx.extra_signatories, covered.farmer),','True,','expire: farmer'),
 (V,'interval.is_entirely_after(tx.validity_range, covered.claim_until)','True','expire: after window'),
 # use token / holds
 (V,'output.address.payment_credential == Script(policy_id) && ','','holds: at script'),
 (V,'RE:&& quantity_of\\(\\s*output\\.value,\\s*policy_id,\\s*name,\\s*\\) == 1','&& True','holds: has token'),
 # ---- CIP-113 covers (new rules)
 (V,'expect [cover_out] = holding_any(tx.outputs, covers)','expect [cover_out, ..] = holding_any(tx.outputs, covers)','activate: only cover output'),
 (V,'quantity_of(cover_out.value, covers, cover) == 1,','True,','activate: cover holds this cover'),
 (V,'RE:(cover_out\\.value, covers, cover\\) == 1,\\s*)minted\\(tx, policy_id\\) == \\[\\],','\\1True,','activate: no furrow mint'),
 (V,'RE:holding_any\\(tx\\.outputs, covers\\) == \\[\\],(\\s*minted\\(tx, policy_id\\))','True,\\1','pay: no cover output'),
 (V,'RE:(holding_any\\(tx\\.outputs, covers\\) == \\[\\],\\s*)minted\\(tx, policy_id\\) == \\[\\],','\\1True,','pay: no furrow mint'),
 (V,'RE:(only created by Activate\\.\\s*)cover_name\\(covered\\.batch, covered\\.index\\) == cover,','\\1True,','pay: token matches datum'),
 (V,'!pairs.has_key(tx.withdrawals, Script(policy_id)),','True,','close: no cover logic'),
 (V,'fn(input) { input.output.address.payment_credential == account },','fn(_input) { True },','logic: follows a spent batch'),
 (V,'RE:(fn cover_policy_of[\\s\\S]*?)registry\\.governing\\(','\\1registry.governing_transfer(','lookup: node minting logic is this script'),
 (V,'RE:(fn register_covers[\\s\\S]*?)registry\\.governing\\(','\\1registry.governing_transfer(','register: node minting logic is this script'),
 (V,'node.transfer_logic_script == account,','True,','register: transfer logic'),
 (V,'node.third_party_logic_script == account,','True,','register: third-party logic'),
 (V,'node.unfracking_logic_script == address.VerificationKey(#""),','True,','register: no unfracking'),
 (V,'node.global_state_cs == #"",','True,','register: no global state'),
 (V,'minted(tx, covers) == [],','True,','register: no cover minted'),
 (V,'quantity_of(tx.mint, registry_node_cs, covers) == 1,','True,','register: only the real insert'),
 (V,'RE:holding_any\\(list\\.map\\(tx\\.inputs, fn\\(input\\) \\{ input\\.output \\}\\), covers\\) == \\[\\],','True,','register: no cover spent'),
 (V,'list.length(assets.flatten(out.value)) == 3,','True,','register batch: no junk tokens'),
 (V,'expect [Pair(cover, -1)] = minted(tx, covers)','expect [Pair(cover, _)] = minted(tx, covers)','expire: burn not mint'),
 (V,'expect [Pair(cover, -1)] = minted(tx, covers)','expect [Pair(cover, -1), ..] = minted(tx, covers)','expire: burn only'),
 (V,'RE:(fn expire[\\s\\S]*?)cover_name\\(covered\\.batch, covered\\.index\\) == cover,','\\1True,','expire: token matches datum'),
 (V,'RE:(covered\\.claim_until\\),\\s*)holding_any\\(tx\\.outputs, covers\\) == \\[\\],','\\1True,','expire: no cover output'),
 # committee (lib/furrow/committee.ak): claim message and quorum rule
 (K,'RE:builtin\\.append_bytearray\\(\\s*claim_domain,','builtin.append_bytearray( #"",','claim: domain tag'),
 (K,'RE:builtin\\.append_bytearray\\(\\s*script_hash,','builtin.append_bytearray( #"",','claim: script hash'),
 (K,'RE:builtin\\.append_bytearray\\(\\s*cover,','builtin.append_bytearray( #"",','claim: cover'),
 (K,'RE:builtin\\.append_bytearray\\(\\s*evidence,','builtin.append_bytearray( #"",','claim: evidence'),
 (K,'builtin.integer_to_bytearray(True, 8, valid_until)','#""','claim: deadline'),
 (K,'quorum >= 1 && ','','committee: quorum at least 1'),
 (K,'list.length(items) >= quorum && ','','committee: enough votes'),
 (K,'m > previous,','True,','committee: strictly ascending'),
 (K,'valid(key, item),','True,','committee: each signature valid'),
 (K,'each_signed(keys, m, rest, member, valid),','True,','committee: every vote checked'),
 (K,'None -> False','None -> True','committee: member in range'),
 (K,'fn(vote) { vote.member },','fn(_vote) { 0 },','approved: member picks the key'),
 (K,'verify_ed25519_signature(key, message, vote.signature)','True','approved: signature over the message'),
 # codes
 (C,'rest == 0 && ','','tree: whole index'),
 (C,'#"00", key','#"01", key','tree: leaf prefix'),
]
miss=[]
for path, pat, rep, name in M:
    src = open(path).read()
    region = src[:cut] if path == V else src
    if pat.startswith('RE:'):
        new, n = re.subn(pat[3:], rep, region, count=1)
    else:
        n = region.count(pat); new = region.replace(pat, rep, 1)
        if n > 1: n = -n
    if n != 1: print(f'{name}: PATTERN COUNT {n}'); miss.append(name); continue
    open(path,'w').write(new + (src[cut:] if path == V else ''))
    r = run()
    print(f'{name}: {"NOT CAUGHT" if r == [] else ("caught by %d" % len(r) if isinstance(r, list) else r)}', flush=True)
    if r == [] or isinstance(r, str): miss.append(name)
    open(path,'w').write(src)
print('PROBLEMS:', miss)
