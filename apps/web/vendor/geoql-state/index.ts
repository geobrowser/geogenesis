/** Relay-style GeoQL: fragments → one document a screen → pages → a normalized store at a reading. */
export {
  fragment, spread, scalar, scalarList, object, list, projected, variable, parameter, fragmentOf, spreadArgs,
  checkField, checkWhere, orderOf, OPERATORS,
} from "./fragment";
export type {
  AnyFragment, CardValue, Claimed, Comparisons, Entity, EntityCard, Field, Fragment, Input, ListArgs,
  ListField, Literal, ObjectField, Operand, Operator, Order, Parameter, ParameterRef, ProjectedCell, ProjectedField,
  ProjectionOf, ScalarField,
  ScalarListField, Selection, SpreadSite, StatementCell, TypeRef, VariableRef, Where,
} from "./fragment";
export {
  prepare, specializationKey, signatureOf, statementSignature, PrepareError, MAX_FIRST, MAX_PLANS, MAX_COLUMNS,
  CARD_SIGNATURE, CARD_COLUMNS, CLAIM_COLUMNS, MAX_CARD_IDS, PROJECTED_COLUMNS, PROJECTED_FIELD,
} from "./prepare";
export type {
  AnyPrepared, Column, ColumnKind, FieldBinding, Node, NodeArgs, NodeKind, Plan, Prepared, Resolved, RootArgs,
  RootField, ScreenDefinition, SelectionBinding, Term, Variable,
} from "./prepare";
export { writeDocument, bindVariables, params, literal, key } from "./writer";
export type { Param, Variables, WriteOptions } from "./writer";
export { pageRequest, pageLimit, CARD_PAGE_SIZE } from "./request";
export type { BridgeRequest, PageRequest } from "./request";
export { readPage, readEnvelope, onePage, checkLayout, propertyIdOf, statementOf } from "./reader";
export type { CardRow, Delta, EntityRecord, ProjectedRow, SourceVersion, Stored, ReadOptions } from "./reader";
export { versionsRequest, readVersions, versionRow, versionCursor, cursorHex, LIST_VERSIONS_COLUMNS, VERSION_SIGNATURE } from "./versions";
export type { VersionRow, VersionsRequest } from "./versions";
export { diffRequest, readDiff, DIFF_COLUMNS } from "./diff";
export type { DiffPage, DiffRequest, DiffRow } from "./diff";
export { readSearch } from "./search";
export { fnv64, documentHash, pageKey, readingDigest, RequestCache } from "./pinned";
export { composeScreen, fieldOf } from "./compose";
export type { ComposedScreen, ScreenComposition } from "./compose";
export type { PinnedRequest, ReadingSlice } from "./pinned";
export type { Highlight, SearchHit, SearchPage } from "./search";
export { Store } from "./store";
export type { Connection, IngestOutcome, ScreenSnapshot } from "./store";
export { cellOf, entityIdOf, textOf, identityOf, GeoqlError, HEX32, HEX_BYTES, none } from "./cell";
export type { Cell, Json } from "./cell";
