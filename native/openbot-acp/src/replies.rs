use super::{OutSender, mask_values, str_field};
use openbot_leading_thought::SplitState;
use serde_json::{Value, json};

pub(super) struct Output<'a> {
    pub out: &'a OutSender,
    pub session: &'a str,
    pub turn: &'a str,
    pub secrets: &'a [String],
}

impl Output<'_> {
    fn item(&self, method: &str, item: &Value) {
        super::notify(
            self.out,
            method,
            json!({"threadId": self.session, "turnId": self.turn, "item": item}),
        );
    }

    fn delta(&self, id: &str, phase: &str, start: bool, text: &str) {
        if start {
            self.item(
                "item/started",
                &json!({"id": id, "type": "agentMessage", "phase": phase}),
            );
        }
        super::notify(
            self.out,
            "item/agentMessage/delta",
            json!({
                "threadId": self.session, "turnId": self.turn, "itemId": id, "delta": mask_values(text, self.secrets)
            }),
        );
    }

    fn complete(&self, id: &str, phase: &str, text: &str) -> Value {
        let item = json!({"id": id, "type": "agentMessage", "phase": phase, "text": mask_values(text, self.secrets)});
        self.item("item/completed", &item);
        item
    }

    fn id(&self, role: &str, index: usize) -> String {
        if index == 0 {
            format!("{}:{role}", self.turn)
        } else {
            format!("{}:{role}:{index}", self.turn)
        }
    }
}

#[derive(Default)]
pub(super) struct Replies {
    stream: bool,
    per_message: bool,
    leading: Option<SplitState>,
    message: Option<String>,
    steered: Option<String>,
    paragraph: bool,
    answer: String,
    index: usize,
    held: Vec<(String, String)>,
    thought: String,
    thought_index: usize,
    retry_note: Option<String>,
    retry_item: Option<usize>,
    interrupted: Option<String>,
    unread: Vec<(String, bool)>,
    pub completed: Vec<Value>,
}

impl Replies {
    pub fn new(params: &Value, stream: bool) -> Self {
        Self {
            stream,
            per_message: params["messagePerId"] == true,
            leading: (params["leadingTaggedThoughts"] == true).then(SplitState::default),
            retry_note: str_field(params, "retryNote"),
            ..Self::default()
        }
    }

    pub fn has_output(&self) -> bool {
        !self.answer.is_empty()
            || !self.thought.is_empty()
            || !self.held.is_empty()
            || !self.completed.is_empty()
    }

    pub fn begin_steer(&mut self, id: Option<&str>) -> Option<String> {
        if let Some(id) = id
            && !self.unread.iter().any(|(key, _)| key == id)
        {
            self.unread.push((id.to_owned(), false));
        }
        self.message.clone()
    }

    pub fn end_steer(&mut self, id: Option<&str>, open_reply: Option<&str>, accepted: bool) {
        if accepted && open_reply.is_some() && open_reply == self.message.as_deref() {
            self.steered = self.message.clone();
        }
        if let Some(id) = id {
            self.unread.retain_mut(|(key, read_pending)| {
                if key != id {
                    return true;
                }
                *read_pending = accepted;
                accepted
            });
        }
    }

    pub fn activity(&mut self) {
        self.unread.retain(|(_, accepted)| !accepted);
    }

    pub fn unread(&self) -> Vec<&str> {
        self.unread.iter().map(|(id, _)| id.as_str()).collect()
    }

    pub fn think(&mut self, out: &Output, text: &str) {
        if text.is_empty() {
            return;
        }
        out.delta(
            &out.id("thought", self.thought_index),
            "commentary",
            self.thought.is_empty(),
            text,
        );
        self.thought.push_str(text);
    }

    fn finish_thought(&mut self, out: &Output) {
        if self.thought.is_empty() {
            return;
        }
        self.completed.push(out.complete(
            &out.id("thought", self.thought_index),
            "commentary",
            &self.thought,
        ));
        self.thought.clear();
        self.thought_index += 1;
    }

    fn append(&mut self, out: &Output, text: &str) {
        if text.is_empty() {
            return;
        }
        self.finish_thought(out);
        if let Some(index) = self.retry_item.take()
            && let Some(note) = self.retry_note.as_deref()
        {
            let id = self.completed[index]["id"].as_str().unwrap_or_default();
            self.completed[index] = out.complete(id, "commentary", note);
        }
        let start = self.answer.len();
        if self.paragraph && start > 0 && !self.answer.ends_with("\n\n") {
            if !self.answer.ends_with('\n') {
                self.answer.push('\n');
            }
            self.answer.push('\n');
        }
        self.paragraph = false;
        self.answer.push_str(text);
        if self.stream {
            out.delta(
                &out.id("assistant", self.index),
                "final_answer",
                start == 0,
                &self.answer[start..],
            );
        }
    }

    fn reset_message(&mut self) {
        self.message = None;
        self.steered = None;
        self.paragraph = false;
        if let Some(leading) = self.leading.as_mut() {
            *leading = SplitState::default();
        }
    }

    fn release(&mut self, out: &Output) {
        if let Some(leading) = self.leading.as_mut() {
            let remaining = leading.release();
            self.append(out, &remaining);
        }
    }

    fn hold(&mut self, out: &Output) {
        if self.answer.is_empty() {
            return;
        }
        self.held.push((
            out.id("assistant", self.index),
            std::mem::take(&mut self.answer),
        ));
        self.index += 1;
    }

    pub fn message(&mut self, out: &Output, message: Option<&str>, text: &str) {
        if text.is_empty() {
            return;
        }
        if self.retry_note.is_some() && is_interrupted(text) {
            self.reset_message();
            let mut cut = self.interrupted.take().unwrap_or_default();
            if !self.answer.trim().is_empty() {
                cut = self.answer.trim().to_owned();
            }
            if !cut.is_empty() {
                cut.push_str("\n\n");
            }
            cut.push_str(text.trim());
            self.interrupted = Some(cut);
            self.finish(out, "commentary");
            self.think(out, text.trim());
            self.finish_thought(out);
            return;
        }
        if self.per_message
            && let Some(id) = message
        {
            if self.message.as_deref().is_some_and(|prior| prior != id) {
                self.release(out);
                if self.steered == self.message {
                    self.hold(out);
                }
                self.reset_message();
                self.paragraph = !self.answer.is_empty();
            }
            if self.message.is_none() {
                self.message = Some(id.to_owned());
            }
        }
        if let Some(leading) = self.leading.as_mut() {
            let (thought, answer) = leading.feed(text);
            self.think(out, &thought);
            self.append(out, &answer);
        } else {
            self.append(out, text);
        }
    }

    pub fn retry(&mut self, out: &Output) {
        if self.retry_note.is_none() {
            return;
        }
        self.reset_message();
        if !self.answer.is_empty() {
            self.finish(out, "commentary");
            self.retry_item = self.completed.len().checked_sub(1);
        }
    }

    pub fn finish(&mut self, out: &Output, phase: &str) {
        self.release(out);
        self.reset_message();
        self.finish_thought(out);
        if phase == "final_answer" && self.answer.is_empty() {
            if self.retry_item.take().is_some() {
                self.answer = self.retry_note.clone().unwrap_or_default();
                self.hold(out);
                for (id, text) in self.held.drain(..) {
                    self.completed.push(out.complete(&id, "commentary", &text));
                }
            } else if let Some(cut) = self.interrupted.take() {
                self.answer = cut;
            }
        }
        self.hold(out);
        for (id, text) in self.held.drain(..) {
            self.completed.push(out.complete(&id, phase, &text));
        }
    }
}

fn is_interrupted(text: &str) -> bool {
    let text = text.trim();
    text.starts_with("API Error: ")
        && !text.contains('\n')
        && text.ends_with("The response above may be incomplete.")
}
