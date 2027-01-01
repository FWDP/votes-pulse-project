import type { GeographySelection } from '../types/geography'
import type { ClientCoverageKind, CoverageAssignment } from '../../../shared/clients'

export function geographyForAssignment(kind: ClientCoverageKind, area: CoverageAssignment): GeographySelection {
  return {
    region: kind === 'party-list' ? '' : area.regionCode ?? `${area.id.slice(0, 2)}00000000`,
    province: kind === 'locality' ? area.provinceCode ?? '' : '', district: '',
    locality: kind === 'locality' ? area.id : '',
  }
}

export function expandCoverage(geography: GeographySelection): GeographySelection[] {
  return geography.coverage?.areas.map(area => geographyForAssignment(geography.coverage!.kind, area)) ?? [geography]
}

export function isSameGeography(a: GeographySelection, b: GeographySelection) {
  return (
    a.region === b.region &&
    a.province === b.province &&
    a.district === b.district &&
    a.locality === b.locality
    && a.coverage?.kind === b.coverage?.kind
    && [...(a.coverage?.areas.map(area => area.id) ?? [])].sort().join(',') === [...(b.coverage?.areas.map(area => area.id) ?? [])].sort().join(',')
  )
}
