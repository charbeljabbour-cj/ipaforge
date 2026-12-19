import { describe, expect, it, vi } from 'vitest'

import { enableFeatures } from '@apple/application/developer/app-ids.ts'
import type { DeveloperContext } from '@apple/application/developer/context.ts'
import {
  APP_GROUPS_FEATURE,
  HEALTHKIT_FEATURE
} from '@apple/domain/developer.ts'
import type { AppId, Team } from '@apple/domain/types.ts'
import type { AppleDeps } from '@apple/types.ts'
import { createDict, type PlistDict, silentLogger } from '@ipaforge/kernel'

const team: Team = { id: 'TEAM1', name: 'Test', isFree: true }

const context = () => {
  const teamRequest = vi.fn(async () => createDict())
  const ctx = {
    deps: { logger: silentLogger } as unknown as AppleDeps,
    request: vi.fn(),
    teamRequest,
    skip: () => () => {}
  } as unknown as DeveloperContext

  return { ctx, teamRequest }
}

const appId = (features: PlistDict): AppId => ({
  id: 'APPID1',
  identifier: 'com.example.app.TEAM1',
  name: 'Example',
  features
})

describe('enableFeatures', () => {
  it('turns HealthKit on and keeps the other on/off features', async () => {
    const { ctx, teamRequest } = context()
    await enableFeatures(
      ctx,
      team,
      appId(
        createDict([
          ['gameCenter', true],
          ['push', false],
          ['dataProtection', 'complete']
        ])
      ),
      [HEALTHKIT_FEATURE, APP_GROUPS_FEATURE]
    )
    expect(teamRequest).toHaveBeenCalledTimes(1)
    expect(teamRequest).toHaveBeenCalledWith(team, 'updateAppId', [
      ['appIdId', 'APPID1'],
      ['gameCenter', true],
      ['push', false],
      [HEALTHKIT_FEATURE, true],
      [APP_GROUPS_FEATURE, true]
    ])
  })

  it('sends nothing when every feature is already on', async () => {
    const { ctx, teamRequest } = context()
    await enableFeatures(
      ctx,
      team,
      appId(createDict([[HEALTHKIT_FEATURE, true]])),
      [HEALTHKIT_FEATURE]
    )
    expect(teamRequest).not.toHaveBeenCalled()
  })
})
