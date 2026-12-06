const RESET = '\x1b[0m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';
const BOLD = '\x1b[1m';

let humanOutputToStderr = false;

export function routeLogsToStderr() {
  humanOutputToStderr = true;
}

function colorEnabled(stream) {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  return Boolean(stream.isTTY);
}

function paint(code, text, stream) {
  return colorEnabled(stream) ? `${code}${text}${RESET}` : text;
}

function printLine(line) {
  if (humanOutputToStderr) console.error(line);
  else console.log(line);
}

function humanStream() {
  return humanOutputToStderr ? process.stderr : process.stdout;
}

export function log(msg, style) {
  printLine(style === 'dim' ? paint(DIM, msg, humanStream()) : msg);
}

export function logError(msg) {
  console.error(`${paint(RED, '✖ ERROR:', process.stderr)} ${msg}`);
}

export function logWarn(msg) {
  console.warn(`${paint(YELLOW, '⚠ WARN:', process.stderr)} ${msg}`);
}

export function logStep(msg) {
  printLine(`${paint(CYAN, '→', humanStream())} ${msg}`);
}

export function logResult(key, value, extra) {
  const line = `  ${String(key).padEnd(20)} ${value}`;
  printLine(extra ? `${line}  ${paint(DIM, extra, humanStream())}` : line);
}

export function logHeader(title) {
  const width = 60;
  const border = '═'.repeat(width);
  const stream = humanStream();
  const frame = (text) => paint(BOLD + GREEN, text, stream);
  printLine('');
  printLine(frame(`╔${border}╗`));
  printLine(`${frame('║')} ${title.padEnd(width - 1)}${frame('║')}`);
  printLine(frame(`╚${border}╝`));
  printLine('');
}
