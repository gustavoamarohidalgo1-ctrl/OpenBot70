// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {decodeProcessReply } from "../native-process-reply";export type SearchReply = NonNullable <ReturnType <typeof decodeProcessReply <"conversationSearchPlanResult">>>;export type SearchResult = Extract <SearchReply , {kind : string } >;
