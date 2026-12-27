# Changelog

All notable changes to ChatShell Desktop are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

Each release section is published as the GitHub release notes, the in-app update notes, and the [changelog on chatshell.app](https://chatshell.app/changelog/). A release cannot ship without its section.

## [Unreleased]

## [0.16.1] - 2026-12-27

### Added

- Each finished reply shows its generation speed and time to first token, such as "42.3 tok/s · 1.2 s to first token", next to the reply's actions on hover. The tooltip shows the output token count and generation time, and an estimated count reads "~42.3 tok/s". ([#6](https://github.com/chatshellapp/chatshell-desktop/issues/6))

### Fixed

- Conversation previews in the sidebar and on the contact page show plain text instead of Markdown syntax, and name tables, diagrams, figures, charts, data, and code blocks by title.

## [0.16.0] - 2026-12-26

### Added

- A reply that failed, was stopped, or hit the output limit offers Continue next to Retry. Continue keeps the reply and has the model go on where it stopped, and the new text streams into the same reply. Retry still answers the question again from scratch.
- A reply cut off by a dropped connection continues on its own: up to three tries, after 1, 5, and 15 seconds, and once the network is back when the device is offline. A continued reply keeps its timer running from where it stopped.
- Saved command rules. The approval card offers "Always allow" and "Never" (and "Always allow network" for network requests) and shows the exact rule each saves. Network rules let a matching sandboxed command use the network without asking, write rules open extra folders, and deny rules refuse a command in every mode. Settings > Permissions lists the saved rules to add, edit, and remove.
- The approval card shows why the agent wants to run a command and the rule it suggests, and warns when a command asks to run outside the sandbox.
- Settings > Permissions > Shell names the shell the bash tool uses, with its version and path. On macOS and Linux you can choose bash or zsh, and Automatic follows your login shell. On Windows you can choose PowerShell 7, Windows PowerShell 5.1, or a custom path. ([#5](https://github.com/chatshellapp/chatshell-desktop/issues/5))
- Commands inherit your shell environment, captured from your shell's startup files, with secret values masked in tool output. The capture refreshes when the startup files change, including fish's. The environment settings show what is passed, masked, and withheld, and can skip startup files or use the Visual Studio developer shell on Windows.
- Empty chats show a centered composer with starter suggestions: today's news, last week's markets, an on-this-day quiz, a computer check-up, and ChatShell tips. A suggestion fills the composer without sending.
- Translation has a "Fix formatting" switch, on by default, that turns list-like and table-like text into Markdown lists and tables.
- The translation input recalls earlier source texts with the Up and Down keys.

### Changed

- Attachments in messages show as chips with a thumbnail, name, and size, and the composer shows files, links, and images as cards. The remove button appears on hover.
- The read-only tool calls of a reply, such as web searches, page fetches, and file reads, run at the same time instead of one after another.
- Sandboxed commands can read your home folder and project except a protected list: SSH and GnuPG private keys, password stores and keychains, browser data, shell history, AI tool logins, and ChatShell's own data. CLI tools find their own configuration, and on macOS the keychain is reachable only for commands with network.
- Inside the sandbox, fewer commands stop for approval. Substitutions, subshells, and similar shell structure run contained, while commands built at run time still ask. A command that reads a credential file still asks.
- A reply cut off by closing the app reads "Interrupted", and one whose connection dropped reads "Connection lost", instead of a transport error.
- Onboarding and the provider setup prompt use the same provider settings as Settings > LLM Provider.
- A running tool step shows its tool's icon instead of a spinner that never turned.

### Fixed

- On macOS, quotes and dashes typed in the chat input are no longer turned into curly quotes and em dashes, which shells rejected.
- Sandboxed commands can no longer reach the SSH agent, the session bus, or container engines such as Docker and OrbStack through local sockets on macOS and Linux.
- A command that times out or is stopped now ends with all the processes it started, including ones that left its process group on Linux or its job on Windows, and the timeout notice says so.
- An unfinished command, such as one with an open quote, returns a syntax error instead of hanging until it times out. Here-documents work in sandboxed zsh.
- When bash, edit, write, grep, glob, or kill_shell fails, the model sees why instead of a generic failure.
- On Windows, a Store-installed PowerShell stays in the sandbox. PowerShell errors show as plain text, and a script PowerShell 7 rejects without a message gets a note naming the likely cause.
- On Windows, a command refused access to the Credential Manager is reported as a credentials denial.
- Photos attached from a phone no longer show rotated.
- Clicking a translation target button for the result on screen translates again. A translation whose stream broke shows the error and is not saved to history or the cache.
- A new translation's unsent text is kept while you look at history or a running translation.
- A continued reply no longer runs its first word into the reply's last word or repeats words at the join.

## [0.15.1] - 2026-12-22

### Changed

- Settings has a new layout. Every section uses the same page header and grouped rows, the sidebar is grouped into AI, Tools, App, and System, and a search box finds settings by name or description. Appearance and Language are merged into General, and About shows the version and update status.
- MCP servers in Settings have an empty state, ask before deleting, and keep edit and delete in a menu.
- The LLM Provider page shows a compact header with the provider's logo, name, and whether it is configured.
- Onboarding detects LM Studio and llama.cpp as well as Ollama, shows the logo of each server it found, and offers "Check again" when none is running.
- File sizes of 1 GB and more show in GB instead of thousands of MB.

### Fixed

- On macOS, the app comes to the front after an update restarts it, and clicking the Dock icon during the restart no longer opens a second instance.
- On Windows, installing an update saves running replies, closes shell sessions, and finishes syncing before the installer starts.
- When the sidebar is collapsed, the New conversation button no longer covers the settings icon.
- Web search result titles from Yahoo no longer include the site name and page path, and Bing snippets no longer end in "Read more".
- A Yahoo search whose connection dropped is retried once instead of falling back to the much slower system WebView.

## [0.15.0] - 2026-12-21

### Added

- Sign in with a ChatGPT or GitHub Copilot account to use its models, with no API key. The sign-in is stored in the system keychain.
- New providers: Venice, Doubleword, OpenCode Zen, OpenCode Go, Tencent Hunyuan, and llama.cpp.
- A reasoning level button next to the model selector: Default, Off, Low, Medium, or High. It is saved per conversation, lists only the levels the model accepts, and hides for models without a reasoning control. If the provider rejects a level, the reply retries with the next one.
- Several translations can run at once, like conversations. "New translation" opens a blank editor while the previous one keeps streaming, and running translations sit at the top of the history with a spinner and a stop action.
- Settings > MCP Servers shows each server's icon, and lists its resources, resource templates, and prompts next to its tools.
- The web fetch tool reads long pages in parts. The page is fetched once and reused for 15 minutes, so reading further does not fetch it again.

### Changed

- Tool calls show the icon of the MCP server, the fetched site, or the search engine that answered. A fetched page is named by its title, and while a call runs, the step line names what it acts on, such as the query, the site, or the file.
- Web search results show as a numbered list with site icons, and web citations in replies show as numbered links. Site icons no longer come from Google's favicon service.
- Translation uses the least reasoning the model accepts, and shows "Thinking..." while the model reasons.
- Test Connection stays a button and reports the outcome below it, with the latency on success. A provider with no models configured is tested by listing its models.
- Unsaved provider settings are kept when you switch to another provider and back, until the settings close.
- Switching to Conversations or Translation no longer opens the sidebar.
- Provider and model icons are redrawn from current brand artwork, and 20 more model vendors have icons. xAI shows as "SpaceXSI (Grok)", and Galadriel is no longer offered.
- Stop now ends a reply while its MCP servers are still connecting.
- Each reply is saved as it streams instead of at the end.

### Fixed

- On Windows, sandboxed commands no longer all fail with error 0x8007000F when a drive letter has no usable volume behind it, such as an empty optical drive or card reader. The sandbox now grants only drives that respond, and a launch error names the drives it granted and skipped. ([#7](https://github.com/chatshellapp/chatshell-desktop/issues/7))
- Installing ChatShell on another device no longer switches devices where you never chose a permission mode from Ask to Auto. A mode you choose still syncs.
- A call to a tool the reply does not offer gets an error the model can read, and the reply goes on instead of failing.
- When an MCP tool fails, the model sees why, such as rejected credentials or an unknown tool, instead of a generic failure. An MCP server you never signed in to reports that it needs a sign-in instead of showing as unreachable.
- A model set in Settings for side tasks such as titles is used only while it still exists and its provider is enabled. Otherwise the conversation's own model does the task.
- Quitting the app stops running replies and saves them first. Tool calls left unfinished by a previous run no longer show a spinner forever.
- A reply that could not be saved shows an error instead of looking finished.
- Model icons matched the wrong vendor for some models, such as Nemotron, DeepSeek R1 distills, and Meta Muse models.
- Provider settings no longer cut off Test Connection, Manage Models, and Save during an OAuth sign-in.
- Lists in the sidebar, such as translation history, no longer spill past its right edge.
- Page banners on the translation page show under its toolbar instead of above it.
- A tool call that was denied permission shows as failed instead of successful, and files from a denied write or edit no longer show as produced.
- MCP OAuth sign-in rejects a callback whose state does not match the sign-in that started it.

## [0.14.1] - 2026-12-14

### Changed

- Each conversation keeps its own unsent draft: the text, attached files, and the model or assistant picked in it. Text typed in one conversation no longer appears in another, and an unsent new conversation is still there when you return to New chat.
- A new conversation starts with the model or assistant that wrote the most recent reply in any conversation. Opening an older conversation no longer changes it.
- Translation history moves into the sidebar, in the same list-and-detail layout as other sections, with a filter, a "Save history" switch, and "Clear history". The history button in the header shows or hides it. Narrow windows keep the popover.

### Fixed

- Opening the app or switching models no longer sends a request to the model. The check of whether a model can review actions in Auto mode now runs only when an Auto conversation first makes a tool call that needs it, so with a local server such as LM Studio or Ollama it no longer loads the selected model at startup or each model you switch to. Conversations in Ask or Yolo mode, and replies without tool calls, never run the check. If the check fails, a notice says the conversation switched from Auto to Ask and why. ([#4](https://github.com/chatshellapp/chatshell-desktop/issues/4))

## [0.14.0] - 2026-12-13

### Changed

- A redesigned view of the assistant's work. Each reply has one header line that reads "Thinking for X seconds" or "Working for X seconds" while it runs, and "Thought for X seconds" or "Worked for X seconds" with a check, stopped, or failed mark once it ends. Consecutive tool calls and thinking fold into one line that names the current step, and expand in place to each step's details.
- While the model thinks, its reasoning types out on the thinking line. Click the line to read the full thought.
- A failed or blocked tool call no longer marks the reply as failed. The assistant says in its answer what it could not do, and the call shows its own status in the details. A blocked call's review card still offers to run it anyway.
- Tables, code, Mermaid diagrams, SVG figures, and generated UI no longer have a title bar or frame. Their actions appear as icons on hover, and the source and full-size views open in dialogs.
- Jump to latest is a round button with a progress ring.
- A new conversation's generated title types into the page header, as it already did in the sidebar.
- Replies start sooner. Recently checked MCP servers are used right away and rechecked in the background, opening a conversation connects its servers ahead of time, the Auto mode check tries the setting that worked last time first, and the conversation title is generated alongside the reply. If preparing a reply still takes over a second, the header names the slow step, such as connecting MCP servers or reading attachments.

### Fixed

- On Linux, pasting a copied image such as a screenshot into the message box attaches it. Before, nothing happened. ([#3](https://github.com/chatshellapp/chatshell-desktop/issues/3))
- The conversation column no longer shifts a few pixels sideways when a short conversation changes height.
- A finished reply no longer flashes as plain text before its steps appear, and avatars no longer flash their fallback letter. Opening a conversation no longer shows plain text that then folds into steps.
- With reduced motion on, spinners show a still mark.
- Windows builds no longer include the diagnostic data component of Microsoft's sandbox (MXC), so the Windows sandbox sends no diagnostic data to Microsoft.

## [0.13.0] - 2026-12-10

### Added

- Sync on Windows and Linux. Pick a folder kept up to date by Dropbox, OneDrive, Google Drive, Syncthing, Nextcloud, or a network share, and ChatShell syncs its encrypted snapshot through it. Onboarding asks for the folder first, and Settings shows and changes it.
- On Windows, the bash tool runs in PowerShell, and tool calls run in the Windows MXC sandbox where it is available. Settings shows the sandbox status.
- Sync settings warn when iCloud Drive is not uploading or downloading the snapshot, and Sync now and Force publish show a warning instead of reporting success.

### Fixed

- Settings screens show the stored values again. For example, Settings > Permissions showed Ask when the default permission mode was Auto.
- Web search no longer waits about two minutes on a search engine the machine cannot reach. It moves on to the next engine and notes why the first was skipped.
- A figure whose closing fence the model left out now renders, and the rest of the reply shows as normal text instead of disappearing into the figure.

## [0.12.0] - 2026-11-18

### Added

- Dark mode. Settings > Appearance offers Light, Dark, and System themes. System is the default and follows the OS appearance as it changes. ([#2](https://github.com/chatshellapp/chatshell-desktop/issues/2))
- The assistant can ask you questions mid-reply, with single or multiple choice options, a recommended answer, and a free-text box. Skip a question or choose to chat about it instead. Turn it on or off as a built-in tool.
- MCP servers can ask for input during a tool call. A form opens next to the approval card, and URL requests open the browser only when you click.
- MCP prompts appear in the prompt picker. Fill in their arguments and the rendered text is inserted into the message box for review.
- A new tool lets the assistant read MCP server resources. Large text is trimmed and binary contents are saved with the conversation's tool output.
- MCP servers that ask for workspace roots get the conversation's working directory, or its scratch folder when none is set.
- MCP tool calls show server progress on the running tool card, and the tool list refreshes when the server reports a change.
- MCP server settings add a tool-call timeout and a Trust tool annotations switch, off by default. When it is on, tools the server marks as read-only run without asking.
- An experimental switch per MCP server to use the 2026-07-28 protocol. Servers that do not support it fall back to the earlier version.
- Parameter presets have an Additional Parameters (JSON) field for provider-specific fields, such as `{"reasoning_effort": "low"}`.
- A Review Model picker in Settings > Auxiliary Models chooses the model that reviews actions in Auto mode.

### Changed

- MCP tools that the server marks as destructive always ask for approval and show a warning on the approval card.
- Expired MCP sign-ins are refreshed automatically. When a server needs you to sign in again, a banner in the chat offers to re-authorize, and the server shows a Sign-in expired badge.
- Selected MCP servers connect at the same time instead of one after another.
- MCP tool results show structured content, and tool calls that run too long end with a timeout error instead of hanging.

### Fixed

- Conversations with a deleted model keep its avatar and name.
- Clearing a preset's additional parameters now removes them instead of keeping the old value.
- Images returned by tools now reach the model on OpenRouter, Ollama, Azure, and other Chat Completions-style providers.
- The question and MCP input dialogs keep their title and buttons in view when the form is long.

## [0.11.0] - 2026-11-16

### Added

- Queued messages have a Send now action that stops the current reply and sends that message right away, ahead of the rest of the queue.
- Contacts open a profile page before starting a chat, with details, badges, and recent conversations. Double-click or press Enter to start a chat right away.
- Prompts in the Library open a detail page with the full content, the conversations that use it, and copy, star, edit, duplicate, and delete actions. Use in New Chat sets a system prompt or fills the message box with a user prompt.
- A Presets tab in the Library to create, edit, duplicate, delete, and set the default model parameter preset, with each parameter optionally left to the provider default.
- Assistants can pick a parameter preset, and the selected preset is now actually sent to the model.
- Skills move from Settings to Library > Skills, with a detail page showing SKILL.md, files, and status badges. Settings keeps skill sources, rescan, and enable or disable all.
- ChatShell's own skills sync across devices together with their files.
- Enable All and Disable All apply only to the skills shown when a search is active.
- The sidebar search filters the current list in Library and Contacts.

### Changed

- The New Conversation button sits at the top of the conversation list and shows its shortcut. An icon button appears in the header while the list is collapsed.
- The working directory has its own control in the chat toolbar instead of living in the conversation settings menu.
- Anthropic models are fetched from the Anthropic API, and new providers no longer start with a built-in model list.
- ChatShell's own skills are stored in the app data folder, and the skill installer installs into the shared `~/.agents/skills`. Skills in `~/.chatshell/skills` are moved over automatically.
- Sent images, files, and links, including those of a resent message, appear immediately instead of after the backend stores or fetches them.
- Untitled conversations read "New conversation".

### Fixed

- Starring an assistant no longer wipes its role, description, user prompt, parameter preset, and image avatar.
- Removing a model asks for confirmation, and contact menus that did nothing are now wired up or hidden.
- Skills are no longer deleted for every device when one device lacks a skill's folder.
- Enable All and Disable All no longer mark every skill as downloading.
- Skills marked as hidden from the model are no longer offered to it.
- Image attachments work with every OpenAI-compatible provider, such as MiniMax.
- The thinking card collapses once the answer starts streaming, and scrolling up in it no longer jumps back to the end.
- The @-mention popup is no longer clipped by the message box.
- Cmd/Ctrl+N keeps working after the first use.
- Leftover translation conversations no longer show up in the conversation list or sync to other devices.
- Quitting during sync no longer crashes, and shutdown no longer hangs on blocking work.

## [0.10.2] - 2026-11-11

### Changed

- The sent message appears in the conversation immediately instead of after the send completes.
- When Auto mode is unavailable, it stays in the permission mode menu as a disabled option with a plain explanation, such as a bad key, a missing model, or a rate limit. The provider's raw error is shown on hover.

### Fixed

- Replies to a conversation that runs in the background now finish correctly after switching to another conversation, instead of staying stuck in the streaming state.
- Sending in one conversation no longer disables sending in every other conversation.
- Switching back to a conversation that is still replying no longer hides the reply until the next reload.
- The "Waiting for response" timer keeps counting across conversation switches instead of restarting at 0s.
- A failed send no longer leaves the conversation stuck waiting for a reply.
- A queued message that fails to send is kept at the head of the queue with the error and a Retry action, instead of being lost.
- Translation output is kept intact around think tags, HTML, and model control tokens.

## [0.10.1] - 2026-11-10

### Changed

- Line charts fit their value axis to the data instead of starting at zero, so small movements stay visible. Bar and area charts keep a zero baseline.
- Chart lines are drawn as straight segments between points, and single-series line charts label their first and last values.
- Charts can show a unit, such as a currency or a short suffix, on axis ticks, tooltips, and point labels.
- Line and area charts with dated labels space points by date and show month, year, or day ticks. Tooltips show the full date.

### Fixed

- Claude models now show their reasoning, and their replies are no longer cut short at 8,192 tokens.
- Replies cut off at the output limit are saved and marked as cut off instead of ending silently.
- Auto-review works with Claude models that reject disabling thinking, and retries with a larger budget when its verdict is cut off.
- A long reason for Auto mode being unavailable no longer stretches the permission mode menu across the window.

## [0.10.0] - 2026-11-09

### Added

- Auto mode. Tool calls run in the OS sandbox (macOS Seatbelt, Linux bubblewrap) and an auto-review model judges each call before it runs, with an option to run a blocked call anyway. Reviews of a turn's tool calls run together and show as collapsible cards with outcome, risk, and rationale.
- Ask mode also runs bash in the sandbox where one is available, with a single approval card when a command needs to reach the network or write outside the allowed folders.
- Remembered approvals. Choose "Remember on this device" on an approval card, and review or clear what you've remembered in Settings.
- A new Permissions section in Settings with the default permission mode, remembered approvals, bash environment variables, and this machine's sandbox status.
- Charts and KPI cards in assistant replies: bar, line, area, pie, radar, and radial charts, drawn in a shared color palette with figures and Mermaid diagrams.
- Each assistant message lists the files it created or modified, and you can undo a turn's file changes.
- Type @ in the message box to mention and attach a file from the working directory.
- Attach videos, CSV and TSV data files, and folders (as a one-level listing).
- Scanned PDFs can be attached, and the assistant can read their pages as images.
- Translation history, kept on this device only, with search, restore, and a toggle to stop saving.

### Changed

- New conversations default to Auto mode on fresh installs (Ask when the model can't review actions), and switching to Yolo always asks for confirmation.
- Images are resized to fit provider limits when attached, and oversized files are rejected with a clear reason.
- Text attachments too long to send in full include their beginning, and the assistant can read the rest on demand.
- Long command output stays readable in later turns instead of disappearing when the reply ends.
- The assistant keeps deliverables in your working directory and scratch files in a temporary folder.
- Attachments of deleted messages are cleaned up on this device and in the cloud.

### Fixed

- The assistant can no longer read ChatShell's own data folder, and it asks before reading shell configuration files.
- Retrying or regenerating a reply sends the original attachments and fetched pages again.
- Images read by tools reach the model as images rather than text.
- Dollar amounts in replies no longer render as math.
- Translation output only follows new text once you scroll to the bottom.
- Overlapping avatars in the sidebar no longer show a halo around them.

## [0.9.2] - 2026-11-02

### Added

- When an update is available, Settings shows what's new in it, with a link to the full changelog.
- Inline SVG figures in assistant replies, with animation controls, zoom, source view, copy, and save.
- On-device language detection for translation, with Enter choosing the target language based on your input.

### Changed

- Translation has primary and secondary language buttons, defaults based on your system languages, and shortcuts for translating and copying results.
- Cross-device sync responds to cloud changes, window focus, and system wake, and sends pending changes when the app loses focus, sleeps, or quits.
- A new macOS app icon designed for macOS 26, with a fallback for earlier versions.

### Fixed

- Markdown HTML is sanitized, Mermaid uses strict security, and a content security policy restricts scripts and embedded content.
- Adding a provider no longer retains the custom provider you were editing.
- The provider list in Settings scrolls fully, keeping Add Provider accessible.
- Provider and model avatars keep their original brand colors and fit inside circular frames.
- The macOS installer window uses the intended icon sizes and layout in release builds.

## [0.9.1] - 2026-11-01

### Fixed

- Links and files open again from inside the app.
- The macOS build is signed with its iCloud entitlements, so cross-device sync can read the iCloud container.

## [0.9.0] - 2026-10-31

### Added

- In-app updates. ChatShell checks for new versions, verifies every package with minisign, and installs only when you click.
- Tool approval. Choose between asking before each tool call and letting the assistant run tools without asking.
- Conversations are now a message tree. Edit or resend a message to branch, then switch between versions of a reply.
- A welcome screen and plainer first-run copy.
- Translation moves to a full-page split screen.
- Failed and waiting turns are shown in the transcript with a retry button.
- Conversation rows show a generating indicator while a reply streams.
- Bing as a web search engine, with the default engine picked from your time zone.
- Refreshed provider catalog and brand icons.

### Changed

- A new ink-black visual identity across the app.
- New conversations stay drafts until you send the first message.
- The sidebar starts collapsed to the icon rail.
- Each run's process steps are folded under a single header.
- More predictable transcript scrolling while replies stream.
- Switching conversations feels faster.

### Fixed

- A provider setup that cannot connect can now be repaired instead of blocking the app.
- Concurrent tool approval requests queue instead of overwriting each other, and grants are cleared when you switch modes.
- Sync backs off when the iCloud container is congested.
- Messages can no longer be sent while a reply is still streaming.
- Office documents preview through text extraction.
- Web fetch works again with the macOS WebView and with Obscura behind fake-IP proxies.
- Opening an old conversation no longer moves it to the top of the list.

## [0.8.3] - 2026-10-18

### Added

- Press Up and Down in the message box to browse your earlier prompts.
- Office documents can be attached and sent to models that read them.
- Search results are handed to tool-capable models on demand instead of all at once.
- The read tool can read a page range of a PDF.
- Web fetch falls back to a better fetcher when a page comes back empty or broken.

### Changed

- Long conversations scroll and stream much more smoothly.
- Large attachments are loaded on demand instead of being sent inline every turn.

### Fixed

- Screenshot export captures the whole conversation.

## [0.8.2] - 2026-10-14

### Added

- File edits made by the assistant are shown as grouped changes.

### Fixed

- Repeated context compaction in long conversations is more accurate and survives restarts.
- Clearer error messages when an edit is refused because the file changed.

## [0.8.1] - 2026-10-13

### Added

- Text-only models can take image input through a vision fallback model.
- Log storage management with size caps, plus an option to have AI diagnose a log.
- Settings show the version of the model capabilities database.
- A hint for installing Obscura in the web fetch settings.
- A redesigned About section.
- A splash screen while the app starts.

### Fixed

- Links, file dialogs, and file access work again.
- Startup no longer stalls while sync keys load.
- Sync onboarding handles a missing iCloud account and no longer leaves you stuck.

## [0.8.0] - 2026-10-13

### Added

- End-to-end encrypted cross-device sync through iCloud, with the key kept in iCloud Keychain.
- Sync setup as the last step of onboarding.
- Sidebar translator, with a button to continue the translation as a conversation.
- Auxiliary models: route small tasks to a tiny model and image questions to a vision model.
- Context compaction keeps long conversations within the model's window.
- Web fetch uses the system WebView, Obscura, or Chrome, depending on what a page needs.
- Richer rendering of tool results.

### Changed

- Updated model capabilities data, refreshed automatically.
- The sync passphrase flow matches the iOS app.

### Fixed

- Web search uses the provider you configured. ([#1](https://github.com/chatshellapp/chatshell-desktop/issues/1))
- Attachments repaired after a fetch display correctly.
- Ollama providers stay visible after auto-import during onboarding.

## [0.7.1] - 2026-07-20

### Added

- Export a question and its answer as a screenshot, including while the answer is still streaming.

### Fixed

- Follow-up turns with OpenAI Responses API models keep their tool call history.

## [0.7.0] - 2026-04-09

### Added

- A security policy that blocks dangerous shell commands and sensitive file paths for the built-in tools.

## [0.6.4] - 2026-04-08

### Changed

- Shell commands wrapped in harmless helpers are now checked by the security policy too.

## [0.6.3] - 2026-04-01

### Fixed

- Resending a message keeps its original attachments.

## [0.6.2] - 2026-03-27

### Added

- Paste a JSON config to import MCP servers.

### Changed

- Prompt caching is turned on for Anthropic models, which lowers the cost of multi-turn conversations.

### Fixed

- Environment variables for STDIO MCP servers are handled correctly, with clearer error details.

## [0.6.1] - 2026-03-11

### Changed

- Conversations are sorted by the time of their last message.
- Reasoning and tool call history is kept when you continue a conversation.

### Fixed

- Skills with the same name from different sources no longer conflict.
- The copy button copies messages that contain tool calls.
- The message box fills the input area after resizing.
- Several tool calling fixes for streaming reasoning, tool call IDs, and tool outputs.

## [0.6.0] - 2026-03-11

### Added

- Queue messages while a reply is still streaming.
- Skills from several source directories, with search.
- A built-in skill installer.
- Skills are rescanned when you start a conversation or open settings.

### Fixed

- Stopping a reply also stops its running shell command.
- Line numbers are no longer selected when you copy from a code block.
- Long model names no longer break the provider settings layout.
- Saving a new provider keeps the form and confirms the save.

## [0.5.1] - 2026-03-10

### Added

- Model capability awareness from bundled models.dev data.
- Image generation with Gemini 3.1 through OpenRouter.
- The system prompt includes basic environment details such as the OS and date.
- Linux builds.

### Fixed

- Images cannot be pasted or dropped for models without vision support.
- Duplicate messages and images during streaming.
- Removed skills no longer linger in the list.

## [0.5.0] - 2026-03-09

### Added

- Full-text search across your chat history.

## [0.4.12] - 2026-03-09

### Fixed

- Duplicate messages at the end of a reply.

## [0.4.11] - 2026-03-09

### Added

- Interface translations.

### Fixed

- Reasoning display for MiniMax and OpenRouter models.
- OAuth sign-in for MCP servers works again over HTTPS.
- Tool call previews.

## [0.4.9] - 2026-03-06

### Fixed

- On macOS, tools find commands on your shell `PATH` when the app is opened from Finder or the Dock.

## [0.4.6] - 2026-03-06

### Added

- A `kill_shell` tool, persistent shell sessions, and unified tool icons.
- Edit any model from its actions menu.

### Fixed

- Stopping a reply keeps the tool calls and reasoning produced so far.
- Provider API errors show the real details instead of a generic message.
- Duplicate tool names from lazily loaded MCP servers.

## [0.4.5] - 2026-03-04

### Fixed

- The stop button cancels running tool calls immediately.
- Only HTTP MCP servers are probed, and STDIO errors show the full cause.

## [0.4.3] - 2026-03-04

### Added

- `edit` and `write` tools, and the `read` tool can read images and PDFs.
- MCP server connection status and tool lists in settings.
- A prompt to sign in again when an MCP OAuth token expires.
- A connectivity check for provider APIs.
- MCP tool schemas load on demand.

### Changed

- Updated default models for each provider.
- MCP sign-in tokens are stored in the encrypted database instead of the OS keychain.

### Fixed

- Anthropic provider compatibility.
- The MCP refresh button reconnects the server.

## [0.4.1] - 2026-03-03

### Added

- Fork a conversation from any assistant message.
- Resend your own messages.
- OAuth 2.0 and bearer token sign-in for MCP servers.
- Export messages and conversations as screenshots.
- Consecutive tool calls collapse into a group, with icons by tool.
- Reasoning display for models that stream `reasoning_content` or `<think>` tags.

### Fixed

- Inserting a saved prompt places it at the cursor instead of replacing your text.

## [0.4.0] - 2026-03-02

### Added

- Every LLM provider supported by rig, plus MiniMax.
- Custom OpenAI-compatible and Anthropic-compatible providers.
- Add models by hand when a provider's model list cannot be fetched.
- Turn tools, skills, and MCP servers on or off in bulk.

## [0.3.0] - 2026-02-10

### Added

- Skills: reusable capabilities you can attach to assistants and conversations.
- Tools, built-in and MCP, can be configured per assistant.
- A working directory per conversation for the bash tool.

### Changed

- URLs in pasted text are no longer fetched automatically.

## [0.2.0] - 2026-01-05

### Added

- MCP support over HTTP and STDIO, with tool calls across multiple turns.
- New conversations inherit your globally enabled MCP servers.
- `web_search` and `web_fetch` as agent tools.
- Reasoning, tool calls, and text are shown in the order they happened.

## [0.1.1] - 2025-12-28

### Added

- First public release: a desktop AI chat app for your own providers, including OpenAI, Anthropic, Gemini, OpenRouter, and Ollama.
- Web search and web fetch, with a headless browser fallback.
- File, image, and web page attachments by paste, drag and drop, or URL.
- Assistants and a prompt library.
- Markdown rendering with syntax highlighting and Mermaid diagrams.
- API keys encrypted at rest.

[Unreleased]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.16.1...HEAD
[0.16.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.10.2...v0.11.0
[0.10.2]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.8.3...v0.9.0
[0.8.3]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.6.4...v0.7.0
[0.6.4]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.12...v0.5.0
[0.4.12]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.11...v0.4.12
[0.4.11]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.9...v0.4.11
[0.4.9]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.6...v0.4.9
[0.4.6]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.3...v0.4.5
[0.4.3]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.1...v0.4.3
[0.4.1]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/chatshellapp/chatshell-desktop/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/chatshellapp/chatshell-desktop/releases/tag/v0.1.1
