import { spawn } from 'node:child_process';
const build = spawn('npm', ['run', 'build'], { stdio: 'inherit' });
const code = await new Promise((resolve) => build.once('exit', resolve));
if (code !== 0) process.exit(code ?? 1);
const children = [
  spawn(
    'node',
    [
      'node_modules/typescript/bin/tsc',
      '-p',
      'tsconfig.json',
      '--watch',
      '--preserveWatchOutput',
    ],
    { stdio: 'inherit' },
  ),
  spawn('node', ['--watch', '--env-file-if-exists=.env', 'dist/main.js'], {
    stdio: 'inherit',
  }),
];
let closing = false;
function stop(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
for (const child of children) {
  child.on('error', () => stop(1));
  child.on('exit', (code) => {
    if (!closing) stop(code ?? 1);
  });
}
