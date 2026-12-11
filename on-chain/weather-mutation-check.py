# Mutation check for the weather validator: remove one rule at a time and
# confirm some test fails. It edits the sources in place, so run it from a copy:
#   cp -R on-chain /tmp/weather-mut && cd /tmp/weather-mut && python3 weather-mutation-check.py
import json, re, subprocess
V='validators/weather.ak'; T='lib/weather/types.ak'
def run():
    o = subprocess.run(['aiken','check'], capture_output=True, text=True).stdout
    if '"modules"' not in o: return 'DID NOT COMPILE'
    d, _ = json.JSONDecoder().raw_decode(o[o.index('{'):])
    return [t['title'] for m in d['modules'] for t in m['tests'] if t['status'] != 'pass']
cut = open(V).read().index('// --------------------------------- TESTS')
# (file, unique snippet to replace, replacement, name)
M = [
 (V,'expect Some(policy) = datum','expect Some(policy) = Some(testkit.policy())','spend: datum required'),
 # payout
 (V,'rainfall < policy.threshold,','True,','payout: below threshold'),
 (V,'rainfall < policy.threshold,','rainfall <= policy.threshold,','payout: strictly below'),
 (V,'interval.is_entirely_after(tx.validity_range, policy.window_end),','True,','payout: after window'),
 (V,'RE:(Payout[\\s\\S]*?)signed\\(\\s*oracle[\\s\\S]*?signature,\\s*\\),','\\1True,','payout: signature'),
 (V,'RE:output\\.address\\.payment_credential == address\\.VerificationKey\\(\\s*policy\\.farmer,\\s*\\),','True,','payout: to farmer key'),
 (V,'output.datum == InlineDatum(tag),','True,','payout: tagged with OutputReference'),
 (V,'let tag: Data = own_ref','let tag: Data = mock_output_reference(1)','payout: tag is this input'),
 (V,') >= policy.payout_amount,',') >= 0,','payout: amount'),
 (V,'RE:quantity_of\\(\\s*output\\.value,\\s*policy\\.payout_policy,','quantity_of( output.value, usd_policy,','payout: payout policy'),
 (V,'RE:(quantity_of\\(\\s*output\\.value,\\s*policy\\.payout_policy,\\s*)policy\\.payout_name,','\\1usd,','payout: payout name'),
 (V,'lovelace_of(output.value) >= lovelace_of(input.output.value),','True,','payout: policy ada to farmer'),
 # refund with a reading
 (V,'RE:(Refund \\{[\\s\\S]*?)list\\.has\\(tx\\.extra_signatories, policy\\.company\\),','\\1True,','refund: company signs'),
 (V,'rainfall >= policy.threshold,','True,','refund: at or above threshold'),
 (V,'rainfall >= policy.threshold,','rainfall > policy.threshold,','refund: threshold inclusive'),
 (V,'RE:(Refund \\{[\\s\\S]*?)signed\\(\\s*oracle[\\s\\S]*?signature,\\s*\\),','\\1True,','refund: signature'),
 # refund after timeout
 (V,'RE:(RefundAfterTimeout ->[\\s\\S]*?)list\\.has\\(tx\\.extra_signatories, policy\\.company\\),','\\1True,','timeout: company signs'),
 (V,'RE:interval\\.is_entirely_after\\(\\s*tx\\.validity_range,\\s*policy\\.window_end \\+ refund_timeout_ms,\\s*\\),','True,','timeout: after 60 days'),
 (V,'const refund_timeout_ms = 5_184_000_000','const refund_timeout_ms = 5_183_999_999','timeout: exactly 60 days'),
 # oracle and message
 (V,'settings.params.verifier','furrow_testkit.verifier','oracle: key from Settings'),
 (V,'RE:reading_message\\(\\s*script_hash,','reading_message( weather_hash,','message: own script hash'),
 (T,'RE:builtin\\.append_bytearray\\(\\s*domain,','builtin.append_bytearray( #"",','message: domain'),
 (T,'blake2b_256(area),','area,','message: area hashed'),
 (T,'builtin.integer_to_bytearray(True, 8, window_start)','#""','message: window_start'),
 (T,'builtin.integer_to_bytearray(True, 8, window_end)','#""','message: window_end'),
 (T,'builtin.integer_to_bytearray(True, 8, rainfall)','#""','message: rainfall'),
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
