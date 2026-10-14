import json, os, pathlib, subprocess, sys, time

root = pathlib.Path(__file__).resolve().parents[4]
out = pathlib.Path(__file__).parent
env = {k: os.environ[k] for k in ('PATH', 'HOME', 'USER', 'TMPDIR', 'LANG') if k in os.environ}
env.update({'NEXT_TELEMETRY_DISABLED': '1', 'DOTENV_CONFIG_PATH': '/dev/null'})
mode = sys.argv[1]
if mode != 'build':
    env['NODE_OPTIONS'] = '--require=' + str(out / 'no-network.cjs')
if mode == 'regressions':
    names = ['ask-hosted-transport', 'terminal-native-transport', 'terminal-federation', 'native-transport', 'terminal-intelligence', 'terminal-backend-integration', 'market-terminal', 'ai-dyor', 'ai-dyor-phase2', 'agents-server', 'agent-definitions', 'agents-strategy-loops', 'agents-runtime', 'privy-session', 'position-accounting', 'pair-layout', 'pair-graph', 'pair-passport', 'agent-self-pairs']
    commands = [(n, ['node', '--import', 'tsx', 'scripts/validate-' + n + ('.tsx' if n == 'agent-definitions' else '.ts')]) for n in names]
elif mode == 'static':
    files = subprocess.check_output(['git', 'diff', '--name-only', 'c000cf54f52c14289a2b68ee639f2ef79acce107'], cwd=root, text=True).splitlines()
    files = [p for p in files if p.endswith(('.ts', '.tsx'))]
    commands = [('typecheck', ['pnpm', 'typecheck']), ('lint', ['pnpm', 'exec', 'eslint', *files])]
elif mode == 'ui':
    commands = [('ui', ['node', '--import', 'tsx', 'scripts/validate-ask-trader-ui.ts', '/Users/arcrypto/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright', 'chrome', str(out / 'ui')])]
elif mode == 'build':
    env['PAIRFI_BUILD_MEMORY_CACHE'] = '1'
    commands = [('build-safe', ['pnpm', 'build:safe'])]
else:
    raise ValueError(mode)
results = []
for name, cmd in commands:
    start = time.monotonic()
    with (out / (name + '.txt')).open('w') as log:
        result = subprocess.run(cmd, cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
    results.append({'suite': name, 'command': cmd, 'exitCode': result.returncode, 'seconds': round(time.monotonic() - start, 2), 'log': name + '.txt'})
    (out / (mode + '-results.json')).write_text(json.dumps(results, indent=2) + '\n')
    print(f'{name}: exit {result.returncode} ({results[-1]["seconds"]}s)', flush=True)
