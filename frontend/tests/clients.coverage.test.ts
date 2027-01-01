import assert from 'node:assert/strict'
import test from 'node:test'
import { getAssignedGeographySelection, isWithinAssignedCoverage } from '../src/contexts/AuthContext'
import { createCombinedDashboard, createPlaceholderDashboard } from '../src/data/placeholderDashboard'
import { getUserSentimentData } from '../src/hooks/userSentimentData'
import { getPlaceholderTimeline } from '../src/data/placeholderTimeline'
import { applyAssignedPartyList, createElectionSelection } from '../src/utils/elections'
import { geographyForAssignment } from '../src/utils/geography'

const areas = [
  { id: '1381300000', label: 'Quezon City', regionCode: '1300000000' },
  { id: '0301411000', label: 'Marilao', regionCode: '0300000000', provinceCode: '0301400000' },
]
const user = { coverageScope: 'locality' as const, homeLocation: 'Assigned areas', coverageAssignments: areas }

test('multi-area accounts open combined and can narrow only to assigned areas', () => {
  const combined = getAssignedGeographySelection(user)
  assert.deepEqual(combined.coverage, { kind: 'locality', areas })
  assert.equal(isWithinAssignedCoverage(user, combined), true)
  assert.equal(isWithinAssignedCoverage(user, geographyForAssignment('locality', areas[1])), true)
  assert.equal(isWithinAssignedCoverage(user, { ...combined, coverage: { kind: 'locality', areas: [...areas, { id: 'forged', label: 'Forged' }] } }), false)
  assert.equal(isWithinAssignedCoverage(user, { region: '', province: '', district: '', locality: '' }), false)
})

test('combined placeholder dashboards sum totals and retain each area without inventing unique contributor counts', () => {
  const scope = { kind: 'locality' as const, areas }
  const single = areas.map(area => createPlaceholderDashboard(geographyForAssignment('locality', area)))
  const combined = createCombinedDashboard(scope)
  assert.equal(combined.simulation, true)
  assert.equal(combined.totalMentions, single.reduce((sum, data) => sum + data.totalMentions, 0))
  assert.equal(combined.uniqueContributors, null)
  assert.deepEqual(combined.areas.map(area => area.id), areas.map(area => area.id))
  assert.equal(combined.sentiment.reduce((sum, item) => sum + item.value, 0), 100)
  assert.equal(combined.issues[0].mentions, single.reduce((sum, data) => sum + data.issues[0].mentions, 0))
})

test('combined sentiment and timeline volumes equal constituent simulations', () => {
  const combined = getAssignedGeographySelection(user)
  const scopes = areas.map(area => geographyForAssignment('locality', area))
  const sentiment = getUserSentimentData(combined, '30d')
  const singles = scopes.map(scope => getUserSentimentData(scope, '30d'))
  assert.equal(sentiment.topics[0].mentions, singles.reduce((sum, item) => sum + item.topics[0].mentions, 0))
  assert.equal(sentiment.sentiment.positive + sentiment.sentiment.neutral + sentiment.sentiment.negative, 100)
  const timeline = getPlaceholderTimeline(combined, '30d')
  const timelines = scopes.map(scope => getPlaceholderTimeline(scope, '30d'))
  timeline.points.forEach((point, index) => assert.equal(point.volume, timelines.reduce((sum, data) => sum + data.points[index].volume, 0)))
})

test('multiple assigned party-lists open combined and reject unassigned URL focus', () => {
  const user = { coverageScope: 'party-list' as const, partyListId: 'party-one', electionYear: 2025,
    coverageAssignments: [{ id: 'party-one', label: 'One' }, { id: 'party-two', label: 'Two' }] }
  const combined = applyAssignedPartyList(createElectionSelection(), user)
  assert.deepEqual(combined.partyListIds, ['party-one', 'party-two'])
  assert.equal(combined.partyListId, '')
  assert.equal(applyAssignedPartyList(createElectionSelection({ partyListId: 'party-two' }), user).partyListId, 'party-two')
  assert.deepEqual(applyAssignedPartyList(createElectionSelection({ partyListId: 'forged' }), user).partyListIds, ['party-one', 'party-two'])
})
