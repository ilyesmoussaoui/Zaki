import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { found, uuid, type Answer, type MockArea } from './kit.js';

/** An invented mark, drawn as a small picture so that the screen shows a real file. */
const LOGO = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAOYAAAA4BAMAAAAbcJnXAAAAMFBMVEUAAAISEzwrL5cTFEIEBWUREjsREjskKJ1VVaoqLpUqLpYAAP9xcXFxcf8Af38VF0wOhZ/CAAAAEHRSTlMA+v7+A1KsFQOgXQECAgKmkSfxBAAAA6NJREFUeNq9WEFo01AY/pK+2Mrm3AaCpRNi0Qk6ZChDBh0EVthhKGWwkx4KIrR42UV04KHgYSCCO8hmwYOIB0EPRRh6qCOUSg9T1JPIXA1CLx62ChNaGzMPSZq+JG3SLWkuTb73J9/7v/f/739/GdDXIjuRgM8XoR8zUWUZveXsKz3jTvjOyVBPR+Rw8EfNb06WerqYRj210FtthWHgXAW9vEJvotHo2VBP1zPEhAFU6r1czztZAMhmeuln6SoAcM8neucnmQYABCYPtq8AEEwo0UELp5QCANQWPnfHKVsQ0YTKOmiZ4xNe/R3JdSCYNwMvaayRA8Al1AH9op9b1pMEIprFt/aU3BhrQj7G340bmEI2AFzP8VA+tUTNBUC6LIkWPwP6m414vj2pZDMPybx0ilKmTcptYmgxq99dy7QPD95hcXnrjtohboNNpqVq+/DwNFfIPQN81JTNjbZdjVOcuVTztn5bj1wl4aQt26X21CsfWqyPaRkqJEXBIf0V5x2ircVAadNAV1fUwfe/R0VT+qsZMASA+6VtACwA7GkxsNGFn38LreisRiFtQmj3auPAMfQi3YLWH2cAQJ4DBn08JxSpDW8pDIDI6wBX9C1XQisUHCgCwCEekGXfOF+lKLi2IACxWQlgk4JfnA/GaXwEgCgCUHLFfa2Vs01f0HQgWd0CYXgJwCF34jJDqg9TObd+/iuYcQI5JgFAIyH4o+3btAmvpzJC1Cj6fuSKaNkmT1XFL+rdadEXzuD94+aBlS39CPHdn7gl1r6oNqmXFDbpC+eNp9aRpC6pskbcf09xqy35+to68tAoJkLe+UN6Xcm59bNgM7Jr2PS7mHx/l9qW0jYjA4ZebgJ3t0vOWzYHCqblYDPqfa6ESj87G216H7fyzY7SAhgUvPYzNu4UbC4KNxG0jMobn1ZnKustA4kbnMFM5+UE5JhjGMmitV2jU0zOG36SQtgpt1lecCLl5o0+je7gGpqKaxrQIMDMGRtpB6vUDHKOqSCXzZNd17JhS/+ICiggwMSwk7QA41y4yxapymbpVIBjEbq07CK8vSzcLOQ5p0wBoBQ9zc+7WTfd1UlrDHH7rS4sZjIO/+DYFW4WQKTZRPCdel7W3K1F2OC0C2kthfsKgIptb18RAGHb5DNtwcTP22TKUWvnSnY8O9CzY7xzpnjc5TPBSPuaT01uqurV+Y85HHYlLbDX+OOVtll30gKjnv3FykRtsG1b0x2vOP8DRn3t+PWujsUAAAAASUVORK5CYII=',
  ),
  (letter) => letter.charCodeAt(0),
);

/** Every file added so far, for the areas that show one again. */
export const files = new Map<string, { name: string; mimeType: string; bytes: Uint8Array }>();

/** Set by the company page, followed by the vans. */
export let vansMaySell = true;

export const company: MockArea = () => {
  vansMaySell = true;
  const logoFileId = uuid();
  files.set(logoFileId, { name: 'logo.png', mimeType: 'image/png', bytes: LOGO });
  let profile: Answer<typeof api.company.read> = {
    id: uuid(),
    code: 'SIEGE',
    legalName: 'SARL Tell Négoce',
    legalNameAr: 'ش.ذ.م.م تل للتجارة',
    legalForm: 'SARL',
    taxRegime: 'REEL',
    rc: '16/00-0901418B01',
    nif: '000916090141873',
    nis: '000916010012654',
    ai: '16014501217',
    activityLabel: 'Commerce de gros alimentaire',
    shareCapital: '10000000.0000',
    address: '14, zone d’activité, Oued Smar, Alger',
    addressAr: '14، منطقة النشاطات، وادي السمار، الجزائر',
    wilayaCode: '16',
    tradeName: 'Tell Négoce',
    phone: '023 00 00 00',
    email: 'contact@tell-negoce.example',
    website: null,
    taxOffice: 'CPI Dar El Beïda',
    cnasEmployerNumber: '16 0000001 23',
    cacobatphNumber: null,
    blAuthorizationNo: '114/2026',
    blAuthorizationDate: '2026-02-02',
    vanIssueMode: 'BL_THEN_FACTURE',
    closingGraceTime: '12:00',
    stampRefundReducesG50: false,
    logoFileId,
    establishments: [
      {
        id: uuid(),
        code: 'E1',
        name: 'Siège Oued Smar',
        nameAr: 'مقر وادي السمار',
        address: '14, zone d’activité, Oued Smar',
        addressAr: '14، منطقة النشاطات، وادي السمار',
        wilayaCode: '16',
        phone: null,
        nis: null,
        ai: null,
        isHeadOffice: true,
        version: 1,
      },
      {
        id: uuid(),
        code: 'E2',
        name: 'Dépôt Blida',
        nameAr: 'مستودع البليدة',
        address: 'Route de Soumaa, Blida',
        addressAr: 'طريق الصومعة، البليدة',
        wilayaCode: '09',
        phone: null,
        nis: null,
        ai: null,
        isHeadOffice: false,
        version: 1,
      },
    ],
    version: 1,
  };
  return [
    route(api.company.read, () => profile),
    route(api.company.update, ({ body: { version, ...changes } }) => {
      if (version !== profile.version) throw new MockProblem('resource.version_conflict');
      const given = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      profile = { ...profile, ...given, version: version + 1 };
      vansMaySell = profile.vanIssueMode === 'DIRECT_FACTURE' || profile.blAuthorizationNo !== null;
      return profile;
    }),
    route(api.company.logo, () => found(files.get(profile.logoFileId ?? ''))),
    route(api.files.upload, ({ query, body }) => {
      const id = uuid();
      const mimeType = body[0] === 0x89 ? 'image/png' : 'image/jpeg';
      files.set(id, { name: query.name, mimeType, bytes: body });
      return { id, name: query.name, mimeType, sizeBytes: body.length };
    }),
  ];
};
