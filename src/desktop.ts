import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { platform } from 'node:process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const macCli = '/Applications/Orca.app/Contents/Resources/bin/orca'

// Only invoked by an explicit click or palette command. Never pass connection data.
async function cli(args: string[]) {
  const name = platform === 'darwin' && existsSync(macCli) ? macCli :
    platform === 'linux' ? 'orca-ide' : 'orca'
  const { stdout } = await run(name, [...args, '--json'], {
    timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
  })
  const response = JSON.parse(stdout)
  if (!response.ok) throw Error('Orca command failed')
  return response.result
}

export async function showPanel() {
  // A folder install and the community release have different publisher namespaces.
  const list = await cli(['plugin', 'list'])
  const local = list.plugins.some((entry: { pluginKey: string; status: string }) =>
    entry.pluginKey === 'local.omniquota' && entry.status === 'running')
  const id = local ? 'local.omniquota' : 'stixhub.omniquota'
  await cli(['plugin', 'open', id, '--panel', 'omniquota'])
}
