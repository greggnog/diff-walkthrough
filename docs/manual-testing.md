# Testing the Extension by Hand

This guide is for anyone working on Diff Walkthrough. It covers what the automated tests cannot: how the
extension looks and behaves in VS Code, with a real AI agent. Run `npm test` first, and then the parts below
that your change affects.

For a short list of what to check and the requirement behind each item, see
[quickstart.md](../specs/001-change-walkthrough/quickstart.md).

## Automated tests on Windows, macOS, and Linux

`npm test` only covers the system you are on. The workflow in [tests.yml](../.github/workflows/tests.yml) runs the type
checks, the automated tests, and the tests inside VS Code on all three. It starts by itself for every pull request and
every change to `main`. To start it by hand for a branch you pushed:

- **On GitHub**: open **Actions > Tests > Run workflow**, and choose one system or all of them.
- **In a terminal**: `gh workflow run tests.yml -f system=all`, or `linux`, `windows`, or `macos`.

If the Mac job is cancelled without any steps, GitHub had no machine free. Run only that job again.

## What you need

- Node.js 24.5 or later, Git, and VS Code 1.105 or later
- Claude Code, installed and signed in, for parts 1, 2, and 4
- A model in VS Code, for example from Copilot, for part 3
- A GitHub account for parts 6 to 9. Parts 8 and 9 post reviews, so they need a repository of your own with a pull request
  that another account or a workflow opened. See [Test repository](../specs/002-github-pr-review/quickstart.md#test-repository).

Walkthroughs use your own quota. In one trial with Claude Code on a Pro plan, 55 changed lines used about 0.2%
of the 5-hour limit, and 5,000 lines about 1.6%. The sample below has fewer than 30 changed lines. Copilot took
3 requests for it, and may count them toward your allowance.

## Set up

You need two VS Code windows. If you use an AI assistant in VS Code, keep it in a third window, because opening
another folder in its window ends the conversation.

| Window | Open in it | Used for |
|---|---|---|
| Project window | This repository's folder | Running the extension |
| Test window | The sample repository | Everything in parts 1 to 9 |

1. In the **project window**, open a terminal. Install the packages if you have not yet, and create a sample
   repository. The second command prints the sample's path, so copy it.

   ```powershell
   npm install
   npm run fixture
   ```

2. Press **Ctrl+F5** (**Run > Run Without Debugging**). This builds the extension and opens the **test window**, which
   has **[Extension Development Host]** at the top.
3. In the **test window**, use **File > Open Folder** to open the path you copied. Trust the folder if asked.

**After changing the code**, close the test window, then press **Ctrl+F5** in the project window. Start each part with a fresh
sample, because the steps edit it. You can delete old samples from your temporary folder.

**Two things to avoid:**

- **F5** attaches a debugger, which can keep VS Code from ever sending the first request to GitHub. To debug part 6,
  expect "GitHub could not be reached" after 30 seconds.
- **File > New Window** opens a window with the installed copy of the extension, if there is one, and not the one you
  are testing. Use **File > Open Folder** in the test window instead.

### What the sample contains

| Where | What | Why it is there |
|---|---|---|
| Uncommitted | `src/upload.ts` now retries, using the new `src/retry.ts` | A change across two files, with a comment that gives the reason |
| Uncommitted | A function removed from `src/send.ts` | Only removed lines |
| Uncommitted | `package-lock.json` | Generated, so it is left out at first |
| Ignored by Git | `.env`, with a fake token | Must never be listed or sent |
| `feature` branch | A limit on uploads, with the reason in the commit message | Reviewing a branch |
| `main` branch | `CHANGELOG.md`, added after `feature` was created | Must not appear when reviewing `feature` |

## Part 1: Uncommitted changes

Run commands with **Ctrl+Shift+P** (**Cmd+Shift+P** on a Mac).

1. In a terminal, run `git status` and keep the output.
2. Run **Walk Through Uncommitted Changes**. The start screen shows the agents, the files, and the size.
   `package-lock.json` is unchecked, and `.env` is not listed.
3. Choose **Claude Code** and select **Start**. The overview and the list of steps appear first. The steps then
   fill in without changing order. Until it is finished, the bar keeps moving, the time below it counts up, and the
   last file that the agent looked at is named, if there was one.
4. Go through the steps with **Next** or **Alt+Right**. Each has a short text and its own diff. Each reason is
   marked "Inferred" or names its source.
5. Open **Not covered**. `package-lock.json` is listed with a reason.
6. On a step that both adds and removes code, select **Result**. The removed lines disappear. Other steps do
   not have this switch.
7. Select **Open comparison**. VS Code's own before-and-after view opens. Return to the walkthrough.
8. Run `git status` again. The output is the same as in step 1.
9. In `src/upload.ts`, edit a changed line and save. After a moment, its step is marked "Out of date".
10. Run the command again and select **Start**. When the list of steps appears, quickly edit another changed
    line, save, and select **Stop**. If the walkthrough finishes first, try again.
11. The walkthrough is marked incomplete, finished steps can still be read, and the edited step is marked
    "Out of date".
12. If a walkthrough fails before any step is finished, the error has a **Choose another agent** button, which opens
    the start screen again. If some steps were finished, the button is **Create a new walkthrough**.

13. In a C# file with a change deep inside a long method, the row for the hidden lines above it says "in" and the name
    of the method. The name disappears when you show enough lines to see where the method starts.

## Part 2: Branches and commits

1. Run `git status` and keep the output.
2. Run **Walk Through a Branch**. Choose `feature`, then `main`, which is first and marked "suggested".
3. The start screen lists only `README.md` and `src/limit.ts`.
4. Select **Start** and read the steps. A reason may quote the commit message.
5. On any step, **Open comparison** works. **Open file** is not offered, because the branch is not checked out.
6. Run `git status` again. The output is the same, and you are still on `main`.
7. Run **Walk Through a Commit** and choose **Start a change log**. Only `CHANGELOG.md` is listed.
8. Select **Start**. The walkthrough covers only that file.

## Part 3: Models in VS Code

First, send a short message in the Copilot chat to confirm that it works.

1. Run **Walk Through Uncommitted Changes**. The models appear below Claude Code, sometimes after a few seconds.
   No name appears twice.
2. Choose **Auto (Copilot)**. The size limit changes to the one for that model.
3. Select **Start**. If VS Code asks whether Diff Walkthrough may use the model, choose **Allow**.
4. The walkthrough has the same layout as with Claude Code, and `package-lock.json` is under **Not covered**.
5. Close the tab and run the command again. **Auto** is already selected. Select **Cancel**.

**If a model is missing or refused**: the chat menu also shows models that are not given to extensions, probably
because they need another plan. On some plans, Copilot lists a model but refuses requests from extensions. The
extension then says so, and you can choose another.

## Part 4: Your prompts

This part needs Claude Code inside the test window, so that it saves a conversation for the sample repository.

1. In the **test window**, open the Claude Code panel and send:

   > What does src/retry.ts do?

2. In the same conversation, send this, and accept the edit:

   > Try 5 times instead of 3 in src/upload.ts, because the server is busiest on Mondays.

3. Run **Walk Through Uncommitted Changes**. After a moment, **Your prompts** appears, and names the agent that
   will receive them.
4. The prompt about 5 attempts is selected. The question is under **other recent prompts**, and is not selected.
5. Change "on Mondays" to "on Fridays" in the selected prompt.
6. Choose another agent, if there is one. The text above the prompts names that agent, and your edit is kept.
   Choose the agent to use.
7. Select **Start**. The step for `src/upload.ts` should give the reason and say "From your prompt". If it quotes
   the end of the sentence, it says Fridays. It never says Mondays.
8. Run the command again, clear the prompt, and select **Start**. No reason comes from a prompt.
9. Run **Walk Through a Branch** for `feature`. **Your prompts** does not appear. Select **Cancel**.

If Claude Code made the edit with a shell command that contains little of the new code, both prompts are under
**recent prompts** and neither is selected. Select the one about 5 attempts to continue. Edits by subagents are
not found. See [R9 in research.md](../specs/001-change-walkthrough/research.md).

## Part 5: Saved walkthroughs

1. Run **Walk Through Uncommitted Changes**, select **Start**, and wait until all steps are finished.
2. Go to step 1, or to step 2 if there is one, and stay there.
3. Close the tab. Then close the test window, press **Ctrl+F5** in the project window, and open the
   same sample folder.
4. Run **Open a Saved Walkthrough**. The newest is first, with its time and the number of visited steps.
5. Open it. It appears in under 2 seconds, at the step where you stopped, with the visited steps marked. No agent
   is used, so **View > Output > Diff Walkthrough** has no new "Walkthrough ended" line.
6. Open **Overview**. It says what is saved on this computer.
7. In `src/upload.ts`, edit a changed line and save. The walkthrough is marked out of date, and its step still
   shows the code as it was reviewed.
8. Select **Create a new walkthrough**. A new start screen opens. Select **Cancel**.
9. Close the walkthrough and open it again as in step 4. It is still marked out of date.
10. On **Overview**, select **Delete this walkthrough** and confirm. The tab closes, and the walkthrough is no
    longer listed by **Open a Saved Walkthrough**.
11. If others are listed, run **Delete All Saved Walkthroughs** and confirm. None are listed afterwards.

## Part 6: Pull requests

This part contacts GitHub and needs a GitHub account. Any small public pull request with a description and comments on
its code works. It only reads.

1. In the **test window**, run `git status` in a terminal and keep the output. Then use **File > Close Folder**.
2. Copy the link of a public pull request that has comments on its code. Run **Walk Through a Pull Request**. The link
   is already filled in. Press **Enter**.
3. If VS Code asks to sign in to GitHub, allow it. The pull request then opens without asking for the link again.
4. The start screen shows the title, author, state, branches, version, and description. Compare them with GitHub, and
   the number of files too. A warning appears only if the counts differ.
5. Clear **Send the description to the agent** and select **Start**. No reason names the description as its source.
6. Comments appear below their lines. Resolved ones are closed. **Other comments** lists the rest.
7. Select **Open comparison** on a step.
8. Close the tab. In the same window, use **File > Open Folder** to open the sample folder. Run **Open a Saved
   Walkthrough** and choose the pull request. It opens at once, and **Open comparison** and the comments still work.
9. Turn off the network, and open it again. The walkthrough can be read, and it says that GitHub could not be reached.
   Turn the network on again.
10. In the sample folder, run `git status`. The output is the same as in step 1.
11. Run **Walk Through a Pull Request** and type `https://example.com`. The message below the box says what to use.

## Part 7: Draft comments

Drafts stay on this computer, so any public pull request can be used. Nothing is posted.

1. In the **test window**, open a saved walkthrough of a pull request, or create one as in part 6. Go to a step.
2. Point at the number of a changed line. It is underlined. Select it, write a comment, and select **Save draft**.
   The draft appears below the line, marked "Not posted".
3. Select another line number. With the comment box still open, hold **Shift** and select a line number a few lines
   away, of the same color. All of them are marked. With a removed and an added line, it says why that is not possible. Change
   **First line**, write something, and save with **Ctrl+Enter**.
4. Select the number of a removed line, and save a comment on it. It says "old line".
5. Without the mouse, use **Tab** to reach a line number, the arrow keys to move, and **Enter** to comment.
6. Write something without saving, and go to another step. A message leads back to it. Select **Cancel**: it asks first.
7. Next to a "Double-check" point, select **Comment on this**. The text is filled in. Before you save it, **Your
   drafts** does not count it. Save it, or choose another line first.
8. Edit one draft, and delete another.
9. In **Not covered**, if something is listed with **Show code**, open it and comment on a line.
10. Close the test window, press **Ctrl+F5** in the project window, and open the saved walkthrough. The drafts are there.
11. On GitHub, the pull request has no new comments from you.
12. On **Overview**, select **Delete this walkthrough**. If it is the last one of its pull request, the question says how
    many drafts are lost. Cancel, or delete them.

## Part 8: Post a review

This posts to GitHub, so use a pull request in a repository made for testing, never someone's real one.

1. In the **test window**, walk through the test pull request. Draft comments on one line, several lines, and a removed
   line.
2. Select **Submit review**. It shows the pull request, version, your account, how many steps you have not opened, and
   your three comments. No decision is selected.
3. Close the test window, press **Ctrl+F5** in the project window, open the saved walkthrough, and go back to **Submit
   review**. The comments are still there, and nothing is on GitHub.
4. Write an overall comment, and press **Enter** and **Ctrl+Enter** in it. Nothing is posted.
5. Choose **Comment**, then select **Post comments as** your account. It says that the review was posted. **Your drafts** is at 0, and the comments
   appear below their lines.
6. Select **Open it on GitHub**. There is one review, with your overall comment and each comment on the right lines.
7. In the browser, add a commit to the pull request. Back in VS Code, select **Write another review**. It says that there are newer
   commits, and the button needs a confirmation. Write an overall comment, choose **Comment**, confirm, and post it.
8. In the browser, comment on a line with **Start a review**, and do not submit it. In VS Code, select **Write another
   review**. It says that you have an unfinished review. Discard it on GitHub, then select **Check again**.

## Part 9: Approve or request changes

Use a pull request in the test repository that someone else opened, such as one from its workflow.

1. In the **test window**, open its walkthrough and select **Submit review**. No decision is selected, and the button does
   not work yet.
2. Choose **Request changes**. The button names it and your account, and needs an overall comment first. Write one, and
   post it. GitHub shows that you requested changes.
3. Select **Write another review**. Again, nothing is selected. Choose **Approve**, and post it without a comment. GitHub
   shows your approval.
4. Write another review with a short comment. Turn off the network right after you select the button. Usually the page then says that
   it is not known whether the review was posted, or that GitHub could not be reached. Turn the network on, and select **Check
   on GitHub** or **Try again**. If it asks you to wait, check again after a minute. In the end, GitHub has the review at most once,
   and the page says the same as GitHub.
5. Walk through a pull request that you opened yourself. In **Submit review**, only **Comment** can be chosen, and it says
   why.

6. Take away the extension's access to your account: select the **Accounts** button at the bottom left, your GitHub account,
   and **Manage Trusted Extensions**. Clear **Diff Walkthrough**, and confirm. In the walkthrough, go to **Overview** and
   back to **Submit review**. It says that you are not signed in, with the button **Sign in to GitHub**. Select it and
   allow the sign-in. The page then loads by itself.

## When something goes wrong

If the panel is blank, see [the README](../README.md#the-walkthrough-is-blank).

Open **View > Output** and choose **Diff Walkthrough**. Each run adds a line that starts with "Walkthrough
ended", with its agent, times, number of requests, and result. The log contains no code or prompts, so you can
include that line in a bug report.
