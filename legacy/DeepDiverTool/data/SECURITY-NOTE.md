# Removed file: `data/memory-storage.json`

The legacy archive shipped `data/memory-storage.json` (914,196 bytes), a plaintext
JSON dump of in-memory research sessions that contained a live-looking OpenAI API
key repeated 50 times (`openaiApiKey` fields inside task payloads and progress data).

That file was removed from this archive and from this repository. The legacy code
that wrote it (`server/utils/memoryManager.ts`, persisted to `data/memory-storage.json`)
was replaced by the database-backed `research_sessions` table. The leaked key must
be revoked at the provider; it is no longer present anywhere in this repository's
working tree, index, or history.
