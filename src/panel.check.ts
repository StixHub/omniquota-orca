import { defineCheck } from 'orca/testing'

export default defineCheck({
  fresh: {},
  invalidRecord: { secrets: { connection: 'invalid' } },
})
