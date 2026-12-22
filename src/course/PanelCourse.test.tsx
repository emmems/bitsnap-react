import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import type { CourseDataSource, Lesson } from "./types.ts";

const dom = new JSDOM("<!doctype html><div id=root></div>", {
  url: "https://course.test",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
dom.window.Element.prototype.scrollIntoView = () => {};
dom.window.HTMLMediaElement.prototype.load = () => {};

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let PanelCourse: typeof import("./PanelCourse.tsx").PanelCourse;
let LazyPanelCourse: typeof import("../panel/components/LazyPanelCourse.tsx").default;
let sampleCourse: typeof import("./fixtures.ts").sampleCourse;

before(async () => {
  React = await import("react");
  LazyPanelCourse = (await import("../panel/components/LazyPanelCourse.tsx")).default;
  createRoot = (await import("react-dom/client")).createRoot;
  PanelCourse = (await import("./PanelCourse.tsx")).PanelCourse;
  sampleCourse = (await import("./fixtures.ts")).sampleCourse;
});

// The data source of a course that is already loaded is never answered.
const dataSource = new Proxy(
  {},
  { get: () => () => new Promise(() => {}) },
) as CourseDataSource;

describe("panel course navigation", () => {
  it("shows the default item again when the controlled item id is cleared", async () => {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);

    // Mimics the panel page: the item lives in the URL (`?item=`).
    function Page() {
      const [itemId, setItemId] = React.useState<string>();
      return (
        <>
          <button id="back" onClick={() => setItemId(undefined)} />
          <PanelCourse
            dataSource={dataSource}
            initialCourse={sampleCourse()}
            locale="en"
            itemId={itemId}
            onItemChange={setItemId}
          />
        </>
      );
    }

    const current = () =>
      container.querySelector("[aria-current]")?.getAttribute("data-item-id");
    const click = async (selector: string) => {
      await React.act(async () => {
        (container.querySelector(selector) as HTMLElement).click();
      });
    };

    await React.act(async () => {
      root.render(<Page />);
    });
    assert.equal(current(), "l2", "the resume item opens first");

    await click('[data-item-id="l1"]');
    assert.equal(current(), "l1");
    await click('[data-item-id="t1"]');
    assert.equal(current(), "t1");

    await click("#back");
    assert.equal(current(), "l2", "going back to the URL without an item");

    await React.act(async () => {
      root.unmount();
    });
  });
});

describe("course lesson controls", () => {
  async function mount(
    options: {
      locked?: boolean;
      panel?: boolean;
      itemId?: string;
      completed?: boolean;
      video?: boolean;
      progressVideoRef?: string;
      watchAccepted?: (saveIndex: number) => boolean | undefined;
      autoplay?: boolean;
      position?: number;
      preview?: boolean;
    } = {},
  ) {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    const saved: unknown[] = [];
    const navigated: string[] = [];
    dom.window.localStorage.setItem(
      "bitsnap-course-autoplay",
      options.autoplay ? "1" : "0",
    );
    const course = sampleCourse({ type: "video", resumeItemId: "l2" });
    if (options.video)
      course.sections[0].items = course.sections[0].items.filter(
        (item) => item.kind === "lesson",
      );
    course.sections[1].items[0].locked = options.locked ?? false;
    const lesson: Lesson = {
      id: "l2",
      sectionId: "m1",
      title: "Current lesson",
      description: "Lesson description",
      video: options.video
        ? {
            hlsUrl: "https://course.test/lesson.m3u8",
            durationSeconds: 100,
            progressVideoRef: options.progressVideoRef,
          }
        : undefined,
      contentHtml: "",
      attachments: [
        {
          id: "f1",
          name: "Notes.pdf",
          size: 1024,
          url: "https://example.com/notes.pdf",
        },
      ],
      completed: options.completed ?? false,
      positionSeconds: options.position ?? 0,
      myRating: 0,
      averageRating: 0,
      ratingCount: 0,
      prev: { id: "l1", kind: "lesson" },
      next: { id: "l3", kind: "lesson" },
    };
    const source = {
      ...dataSource,
      getCourse: async () => course,
      getTest: () => new Promise(() => {}),
      listSubmissions: async () => [],
      getLesson: async () => lesson,
      listQuestions: async () => [],
      saveProgress: async (input: unknown) => {
        saved.push(input);
        return {
          completed: true,
          completedLessons: 4,
          progressPercent: 100,
          watchAccepted: options.watchAccepted?.(saved.length - 1),
        };
      },
    } as CourseDataSource;
    const Component = options.panel ? LazyPanelCourse : PanelCourse;
    await React.act(async () =>
      root.render(
        <Component
          dataSource={source}
          initialCourse={course}
          itemId={options.itemId ?? "l2"}
          onItemChange={(id) => navigated.push(id)}
          preview={options.preview}
          locale="en"
        />,
      ),
    );
    const click = async (element: Element | null | undefined) => {
      assert.ok(element);
      await React.act(async () => (element as HTMLElement).click());
    };
    const unmount = async () => {
      await React.act(async () => root.unmount());
    };
    return { container, root, saved, navigated, click, unmount };
  }

  function setPlayback(video: HTMLVideoElement, position: number, ranges: number[][]) {
    Object.defineProperties(video, {
      currentTime: { value: position, configurable: true },
      duration: { value: 100, configurable: true },
      played: {
        value: {
          length: ranges.length,
          start: (i: number) => ranges[i][0],
          end: (i: number) => ranges[i][1],
        },
        configurable: true,
      },
    });
  }

  it("saves only ranges actually played across a seek and flushes more on leave", async () => {
    const view = await mount({ video: true, progressVideoRef: "video-reference" });
    const video = view.container.querySelector("video")!;
    const pause = async () => {
      await React.act(async () => video.dispatchEvent(new dom.window.Event("pause")));
    };
    setPlayback(video, 52, []);
    await pause();
    setPlayback(video, 54, [[0.123, 0.756], [52, 54]]);
    await pause();
    setPlayback(video, 0.9, [[0.123, 0.9], [52, 54]]);
    await view.unmount();
    const base = { lessonId: "l2", completed: false, durationSeconds: 100 };
    assert.deepEqual(view.saved, [
      { ...base, positionSeconds: 52 },
      {
        ...base,
        positionSeconds: 54,
        progressVideoRef: "video-reference",
        playedRangesMs: [123, 756, 52_000, 54_000],
      },
      {
        ...base,
        positionSeconds: 0,
        progressVideoRef: "video-reference",
        playedRangesMs: [123, 900, 52_000, 54_000],
      },
    ]);
  });

  it("sends fragmented coverage in request-sized batches", async () => {
    const view = await mount({ video: true, progressVideoRef: "video-reference" });
    const ranges = Array.from({ length: 97 }, (_, i) => [i, i + 0.1]);
    setPlayback(view.container.querySelector("video")!, 96.1, ranges);
    await view.unmount();
    const saves = view.saved as { playedRangesMs: number[]; progressVideoRef: string }[];
    assert.deepEqual(saves.map((save) => save.playedRangesMs.length), [192, 2]);
    assert.ok(saves.every((save) => save.progressVideoRef === "video-reference"));
    assert.deepEqual(
      saves.flatMap((save) => save.playedRangesMs),
      ranges.flat().map((seconds) => Math.round(seconds * 1000)),
    );
  });

  it("resends cumulative coverage after any batch is rejected", async () => {
    for (const rejectedBatch of [0, 1]) {
      const view = await mount({
        video: true,
        progressVideoRef: "video-reference",
        watchAccepted: (index) => index === rejectedBatch ? false : undefined,
      });
      const video = view.container.querySelector("video")!;
      const ranges = Array.from({ length: 97 }, (_, i) => [i, i + 0.1]);
      setPlayback(video, 96.1, ranges);
      const pause = async () => {
        await React.act(async () => video.dispatchEvent(new dom.window.Event("pause")));
      };

      await pause();
      assert.equal(view.saved.length, 2);
      await pause();
      assert.equal(view.saved.length, 4);
      const saves = view.saved as { playedRangesMs: number[] }[];
      assert.deepEqual(
        saves.slice(2).map((save) => save.playedRangesMs),
        saves.slice(0, 2).map((save) => save.playedRangesMs),
      );
      await view.unmount();
      assert.equal(view.saved.length, 4);
    }
  });

  it("keeps resume-only saves for older sources and skips preview saves", async () => {
    for (const preview of [false, true]) {
      const view = await mount({
        video: true,
        progressVideoRef: preview ? "video-reference" : undefined,
        preview,
      });
      setPlayback(view.container.querySelector("video")!, 2.45, [[2, 2.45]]);
      await view.unmount();
      assert.deepEqual(view.saved, preview ? [] : [{
        lessonId: "l2",
        completed: false,
        positionSeconds: 2,
        durationSeconds: 100,
      }]);
    }
  });

  it("offsets the lesson action bar above mobile panel navigation only", async () => {
    for (const panel of [false, true]) {
      const view = await mount({ panel });
      try {
        const bar = view.container.querySelector('[data-lesson-navigation="bar"]')!;
        const article = view.container.querySelector("article")!;
        assert.ok(bar.classList.contains("bottom-[var(--course-mobile-bottom,0px)]"));
        assert.ok(bar.classList.contains("lg:sticky"), "sticky at the bottom on desktop");
        // Padded by the measured bar height, above the panel's tab bar.
        assert.ok(article.classList.contains("pb-[calc(var(--lesson-bar,calc(4rem+env(safe-area-inset-bottom)))+var(--course-mobile-bottom,0px)+1rem)]"));
        assert.match(article.getAttribute("style") ?? "", /--lesson-bar: \d+px/);
        assert.ok(article.classList.contains("lg:pb-0"));
        const wrapper = view.container.querySelector('[class*="--course-mobile-bottom:calc"]');
        assert.equal(Boolean(wrapper), panel);
        if (wrapper) {
          assert.ok(wrapper.classList.contains("[--course-mobile-bottom:calc(56px+env(safe-area-inset-bottom))]"));
          assert.ok(wrapper.classList.contains("md:[--course-mobile-bottom:0px]"));
        }
      } finally {
        await view.unmount();
      }
    }
  });

  it("opens the outline in a mobile bottom sheet and closes it with Escape, the backdrop or a pick", async () => {
    for (const itemId of ["l2", "t1", "l3"]) {
      const view = await mount({ itemId, locked: true });
      try {
        const toggle = view.container.querySelector<HTMLButtonElement>("[data-course-drawer-toggle]")!;
        assert.ok(toggle);
        assert.match(toggle.textContent ?? "", /Outline \(1\/4\)/);
        assert.equal(toggle.getAttribute("aria-expanded"), "false");
        assert.equal(view.container.querySelector('[role="dialog"]'), null);

        await view.click(toggle);
        let drawer = view.container.querySelector('[role="dialog"]')!;
        assert.equal(drawer.id, toggle.getAttribute("aria-controls"));
        assert.equal(drawer.getAttribute("aria-modal"), "true");
        await React.act(async () => {
          dom.window.document.dispatchEvent(
            new dom.window.KeyboardEvent("keydown", { key: "Escape" }),
          );
        });
        assert.equal(view.container.querySelector('[role="dialog"]'), null);

        await view.click(toggle);
        await view.click(view.container.querySelector("[data-course-drawer-backdrop]"));
        assert.equal(view.container.querySelector('[role="dialog"]'), null);

        await view.click(toggle);
        drawer = view.container.querySelector('[role="dialog"]')!;
        await view.click(drawer.querySelector('[data-item-id="l1"]'));
        assert.deepEqual(view.navigated, ["l1"]);
        assert.equal(view.container.querySelector('[role="dialog"]'), null);
        assert.equal(toggle.getAttribute("aria-expanded"), "false");
      } finally {
        await view.unmount();
      }
    }
  });

  it("collapses the outline rail for a wider lesson and remembers it", async () => {
    const view = await mount();
    try {
      const toggle = view.container.querySelector<HTMLButtonElement>("[data-course-rail-toggle]")!;
      assert.ok(view.container.querySelector("[data-course-rail]"));
      assert.equal(toggle.getAttribute("aria-expanded"), "true");
      assert.match(toggle.textContent ?? "", /Theater mode/);
      await view.click(toggle);
      assert.equal(view.container.querySelector("[data-course-rail]"), null);
      assert.equal(toggle.getAttribute("aria-expanded"), "false");
      assert.match(toggle.textContent ?? "", /Show outline/);
      assert.equal(dom.window.localStorage.getItem("bitsnap-course-outline"), "0");
      await view.click(toggle);
      assert.ok(view.container.querySelector("[data-course-rail]"));
    } finally {
      dom.window.localStorage.removeItem("bitsnap-course-outline");
      await view.unmount();
    }
  });

  it("renders underline tabs with counts, switches panels, and supports arrow keys", async () => {
    const view = await mount();
    try {
      const tabs = [
        ...view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ];
      assert.deepEqual(
        tabs.map((tab) => tab.textContent),
        ["Content", "Attachments (1)", "Questions", "Rating"],
      );
      assert.equal(tabs[0].getAttribute("aria-selected"), "true");
      await view.click(tabs[1]);
      assert.equal(tabs[1].getAttribute("aria-selected"), "true");
      const files = view.container.querySelector(
        `[id="${tabs[1].getAttribute("aria-controls")}"]`,
      )!;
      assert.equal(files.classList.contains("hidden"), false);
      const attachment = files.querySelector("[data-course-attachment]")!;
      assert.match(attachment.textContent ?? "", /PDF/);
      assert.match(attachment.textContent ?? "", /1\.0 KB/);
      await React.act(async () =>
        tabs[1].dispatchEvent(
          new dom.window.KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
          }),
        ),
      );
      assert.equal(tabs[2].getAttribute("aria-selected"), "true");
      assert.equal(dom.window.document.activeElement, tabs[2]);
    } finally {
      await view.unmount();
    }
  });

  it("completes the lesson and moves on with one click from the sticky bar", async () => {
    const view = await mount();
    try {
      assert.equal(view.container.querySelector("[data-course-up-next]"), null);
      const bar = () =>
        view.container.querySelector('[data-lesson-navigation="bar"]')!;
      await view.click(bar().querySelectorAll("button")[0]);
      assert.deepEqual(view.navigated, ["l1"]);

      const complete = bar().querySelector<HTMLButtonElement>("[data-course-complete]")!;
      assert.match(complete.textContent ?? "", /Complete and continue/);
      await view.click(complete);
      assert.equal(view.saved.length, 1);
      assert.deepEqual(view.saved[0], {
        lessonId: "l2",
        completed: true,
        positionSeconds: 0,
        durationSeconds: 0,
      });
      assert.deepEqual(view.navigated, ["l1", "l3"]);
      assert.match(
        view.container.querySelector('[aria-live="polite"]')?.textContent ?? "",
        /Lesson completed/,
      );
      assert.match(
        view.container.querySelector("header")?.textContent ?? "",
        /Course completed/,
      );

      // The owner kept the lesson open: it now reads as done, with a next button.
      assert.equal(bar().querySelector("[data-course-complete]"), null);
      assert.match(bar().querySelector("[data-course-completed]")?.textContent ?? "", /Completed/);
      const next = bar().querySelector<HTMLButtonElement>("[data-course-next]")!;
      assert.match(next.textContent ?? "", /Next lesson/);
      await view.click(next);
      assert.deepEqual(view.navigated, ["l1", "l3", "l3"]);
    } finally {
      await view.unmount();
    }
  });

  it("completes without moving on when the next item is locked, and offers the gating test", async () => {
    const view = await mount({ locked: true });
    try {
      const bar = view.container.querySelector('[data-lesson-navigation="bar"]')!;
      const complete = bar.querySelector<HTMLButtonElement>("[data-course-complete]")!;
      assert.match(complete.textContent ?? "", /Mark as completed/);
      await view.click(complete);
      assert.deepEqual(view.navigated, []);
      const upNext = view.container.querySelector("[data-course-up-next]")!;
      assert.match(upNext.textContent ?? "", /Pass the test/);
      assert.equal(
        bar.querySelector<HTMLButtonElement>("[data-course-next]")!.disabled,
        true,
      );
      await view.click(upNext.querySelector("button"));
      assert.deepEqual(view.navigated, ["t1"]);
    } finally {
      await view.unmount();
    }
  });

  it("jumps from a locked lesson straight to its gating test", async () => {
    const view = await mount({ itemId: "l3", locked: true });
    try {
      const button = view.container.querySelector<HTMLButtonElement>("[data-locked-go-to-test]")!;
      assert.ok(button);
      assert.match(button.textContent ?? "", /Go to the test: Test t1/);
      await view.click(button);
      assert.deepEqual(view.navigated, ["t1"]);
    } finally {
      await view.unmount();
    }
  });

  it("shows up next at video end and only autoplays an unlocked next lesson when enabled", async () => {
    for (const autoplay of [false, true]) {
      for (const locked of [false, true]) {
        const view = await mount({ video: true, autoplay, locked });
        try {
          const toggle = view.container.querySelector('[role="switch"]')!;
          assert.equal(toggle.getAttribute("aria-checked"), String(autoplay));
          const video = view.container.querySelector("video")!;
          Object.defineProperty(video, "duration", {
            value: 100,
            configurable: true,
          });
          Object.defineProperty(video, "currentTime", {
            value: 100,
            configurable: true,
          });
          await React.act(async () => {
            video.dispatchEvent(new dom.window.Event("ended"));
          });
          const upNext = view.container.querySelector("[data-course-up-next]")!;
          assert.ok(upNext);
          assert.deepEqual(view.navigated, autoplay && !locked ? ["l3"] : []);
          assert.match(
            upNext.querySelector("button")?.textContent ?? "",
            locked ? /Go to the test/ : /Continue/,
          );
        } finally {
          await view.unmount();
        }
      }
    }
  });

  it("shows the video bar with duration, resume point and an autoplay switch", async () => {
    const view = await mount({ video: true, position: 42 });
    try {
      const bar = view.container.querySelector("[data-course-video-bar]")!;
      assert.match(bar.textContent ?? "", /Current lesson/);
      assert.match(bar.textContent ?? "", /1:40/);
      assert.match(bar.querySelector("[data-course-resume]")?.textContent ?? "", /Resuming at 0:42/);
      const toggle = bar.querySelector<HTMLButtonElement>('[role="switch"]')!;
      assert.equal(toggle.getAttribute("aria-checked"), "false");
      await view.click(toggle);
      assert.equal(toggle.getAttribute("aria-checked"), "true");
      assert.equal(dom.window.localStorage.getItem("bitsnap-course-autoplay"), "1");
      assert.ok(view.container.querySelector("[data-course-stage]")?.classList.contains("bg-neutral-950"));
    } finally {
      await view.unmount();
    }
  });

  it("opens the current section by default and toggles sections with aria-expanded", async () => {
    const view = await mount();
    try {
      const outline = view.container.querySelector("[data-course-rail] nav")!;
      const current = outline.querySelector(
        '[data-section-id="m1"] h3 button',
      )!;
      const other = outline.querySelector('[data-section-id="m2"] h3 button')!;
      assert.equal(current.getAttribute("aria-expanded"), "true");
      assert.equal(other.getAttribute("aria-expanded"), "false");
      await view.click(current);
      assert.equal(current.getAttribute("aria-expanded"), "false");
      await view.click(other);
      assert.equal(other.getAttribute("aria-expanded"), "true");
      assert.equal(
        outline.querySelector('[data-section-id="m2"] [hidden]'),
        null,
      );
    } finally {
      await view.unmount();
    }
  });
});

describe("course overview and preview", () => {
  async function render(props: Record<string, unknown> = {}) {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    const navigated: string[] = [];
    const course = sampleCourse({
      description: "Everything about the thing.",
      coverUrl: "https://course.test/cover.jpg",
    });
    course.sections[0].description = "Start here.";
    const source = {
      ...dataSource,
      getLesson: async (id: string) => ({
        id,
        sectionId: "m1",
        title: `Lesson ${id}`,
        description: "",
        contentHtml: "",
        attachments: [],
        completed: false,
        positionSeconds: 0,
        myRating: 0,
        averageRating: 0,
        ratingCount: 0,
      }),
      listQuestions: async () => [],
    } as CourseDataSource;
    await React.act(async () =>
      root.render(
        <PanelCourse
          dataSource={source}
          initialCourse={course}
          locale="en"
          onItemChange={(id) => navigated.push(id)}
          {...props}
        />,
      ),
    );
    const click = async (element: Element | null | undefined) => {
      assert.ok(element);
      await React.act(async () => (element as HTMLElement).click());
    };
    return {
      container,
      navigated,
      click,
      unmount: () => React.act(async () => root.unmount()),
    };
  }

  it("opens the course overview with cover, description, modules and a continue button", async () => {
    const view = await render();
    try {
      assert.equal(view.container.querySelector("[data-course-hub]"), null, "the lesson opens first");
      const toggle = view.container.querySelector("[data-course-overview-toggle]")!;
      await view.click(toggle);
      const hub = view.container.querySelector("[data-course-hub]")!;
      assert.ok(hub);
      assert.equal(toggle.getAttribute("aria-pressed"), "true");
      assert.equal(
        hub.querySelector("[data-course-cover]")?.getAttribute("src"),
        "https://course.test/cover.jpg",
      );
      assert.match(hub.querySelector("[data-course-description]")?.textContent ?? "", /Everything about the thing/);
      assert.match(hub.textContent ?? "", /Start here\./);
      assert.match(hub.textContent ?? "", /Module 1/);
      assert.match(hub.textContent ?? "", /1\/2 lessons/);
      assert.equal(hub.querySelector('[data-hub-section-id="m2"]')?.getAttribute("data-locked"), "true");

      const cta = hub.querySelector("[data-course-hub-cta]")!;
      assert.match(cta.textContent ?? "", /Continue: Lesson l2/);
      await view.click(cta);
      assert.deepEqual(view.navigated, ["l2"]);
      assert.equal(view.container.querySelector("[data-course-hub]"), null);

      await view.click(toggle);
      await view.click(view.container.querySelector('[data-hub-solve-test="t1"]'));
      assert.deepEqual(view.navigated, ["l2", "t1"]);
    } finally {
      await view.unmount();
    }
  });

  it("starts a fresh course from the overview and falls back to a typographic cover", async () => {
    const course = sampleCourse({ completedLessons: 0, progressPercent: 0, coverUrl: undefined });
    course.sections[0].items[0].completed = false;
    const view = await render({ initialCourse: course });
    try {
      await view.click(view.container.querySelector("[data-course-overview-toggle]"));
      const hub = view.container.querySelector("[data-course-hub]")!;
      assert.equal(hub.querySelector("[data-course-cover]"), null);
      assert.match(hub.querySelector("[data-course-hub-cta]")?.textContent ?? "", /Start the course/);
    } finally {
      await view.unmount();
    }
  });

  it("flags a partly locked module and a locked final test with the reason", async () => {
    const course = sampleCourse();
    // Only one lesson of the module waits for the test.
    course.sections[1].items[1] = { ...course.sections[1].items[1], locked: false, lockReason: undefined };
    course.finalItems[0] = {
      ...course.finalItems[0],
      locked: true,
      lockReason: { gatingTestId: "t1", gatingTestTitle: "Test t1" },
    };
    const view = await render({ initialCourse: course });
    try {
      await view.click(view.container.querySelector("[data-course-overview-toggle]"));
      const hub = view.container.querySelector("[data-course-hub]")!;
      const module2 = hub.querySelector('[data-hub-section-id="m2"]')!;
      assert.equal(module2.getAttribute("data-locked"), "true");
      assert.ok(module2.querySelector('[data-hub-solve-test="t1"]'));
      assert.match(
        module2.querySelector('[data-hub-item-id="l3"] [data-hub-lock-text]')?.textContent ?? "",
        /Test t1/,
      );
      assert.equal(module2.querySelector('[data-hub-item-id="l4"] [data-hub-lock-text]'), null);

      const final = hub.querySelector('[data-hub-section-id="final"]')!;
      assert.ok(final.querySelector("[data-hub-locked-banner]"));
      assert.match(final.querySelector('[data-hub-item-id="t2"]')?.getAttribute("title") ?? "", /Test t1/);
      await view.click(final.querySelector('[data-hub-solve-test="t1"]'));
      assert.deepEqual(view.navigated, ["t1"]);
    } finally {
      await view.unmount();
    }
  });

  it("leaves the overview when the owner selects another item", async () => {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    function Page() {
      const [itemId, setItemId] = React.useState<string>();
      return (
        <>
          <button id="pick" onClick={() => setItemId("l1")} />
          <PanelCourse
            dataSource={dataSource}
            initialCourse={sampleCourse()}
            locale="en"
            itemId={itemId}
            onItemChange={setItemId}
          />
        </>
      );
    }
    await React.act(async () => root.render(<Page />));
    try {
      await React.act(async () =>
        (container.querySelector("[data-course-overview-toggle]") as HTMLElement).click(),
      );
      assert.ok(container.querySelector("[data-course-hub]"));
      await React.act(async () => (container.querySelector("#pick") as HTMLElement).click());
      assert.equal(container.querySelector("[data-course-hub]"), null);
      assert.equal(
        container.querySelector("[aria-current]")?.getAttribute("data-item-id"),
        "l1",
      );
    } finally {
      await React.act(async () => root.unmount());
    }
  });

  it("shows the preview banner and never lets the preview send a question", async () => {
    const view = await render({ preview: true });
    try {
      assert.match(
        view.container.querySelector("[data-course-preview]")?.textContent ?? "",
        /Preview.*not saved/,
      );
      await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      const form = view.container.querySelector("form")!;
      assert.equal(form.querySelector("textarea")?.disabled, true);
      assert.equal(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled, true);
      assert.ok(view.container.querySelector("[data-course-preview-note]"));
      // The preview cannot complete a lesson either: the bar only moves on.
      const bar = view.container.querySelector('[data-lesson-navigation="bar"]')!;
      assert.equal(bar.querySelector("[data-course-complete]"), null);
      assert.ok(bar.querySelector("[data-course-next]"));
    } finally {
      await view.unmount();
    }
  });
});

describe("lesson check", () => {
  type Calls = {
    feedback: Array<{ testId: string; questionId: string; answer: unknown }>;
    submits: Array<{ testId: string; answers: Record<string, unknown> }>;
    saves: Array<{ lessonId: string; completed: boolean }>;
    navigated: string[];
  };

  async function mountCheck(
    options: {
      feedback?: boolean;
      attemptCount?: number;
      latest?: number;
      completed?: boolean;
      video?: boolean;
      last?: boolean;
      title?: string;
      failFeedback?: number;
      failSubmit?: number;
    } = {},
  ) {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    const calls: Calls = { feedback: [], submits: [], saves: [], navigated: [] };
    const course = sampleCourse({ resumeItemId: "l2" });
    course.sections[1].items[0].locked = false;
    let feedbackFailures = options.failFeedback ?? 0;
    let submitFailures = options.failSubmit ?? 0;
    const lesson: Lesson = {
      id: "l2",
      sectionId: "m1",
      title: "Pivot tables",
      description: "Lesson description",
      contentHtml: "",
      attachments: [],
      completed: options.completed ?? true,
      positionSeconds: 0,
      myRating: 0,
      averageRating: 0,
      ratingCount: 0,
      prev: { id: "l1", kind: "lesson" },
      next: options.last ? undefined : { id: "l3", kind: "lesson" },
      ...(options.video
        ? { video: { hlsUrl: "https://stream.test/l2.m3u8", durationSeconds: 100 } }
        : {}),
      check: {
        testId: "c1",
        title: options.title ?? "Lesson check",
        questionCount: 3,
        attemptCount: options.attemptCount ?? 0,
        latestScorePercent: options.latest,
      },
    };
    if (options.last) {
      // The lesson is the last item of the course.
      course.sections = [{ ...course.sections[0], items: course.sections[0].items.slice(0, 2) }];
      course.finalItems = [];
    }
    const test = {
      id: "c1",
      title: "Lesson check",
      description: "",
      gating: false,
      passThresholdPercent: 0,
      attemptsAllowed: 0,
      attemptCount: 0,
      bestScorePercent: 0,
      passed: false,
      questions: [
        {
          id: "q1",
          prompt: "Count instead of sum: what do you change?",
          points: 1,
          config: {
            type: "mcq",
            multiple: false,
            choices: [
              { id: "a", label: "Refresh the table" },
              { id: "b", label: "Value field settings → Sum" },
            ],
          },
        },
        // A kind added after this player: no screen, no answer.
        { id: "q2", prompt: "Explain in your words", points: 1, config: { type: "open_answer" } },
        {
          id: "q3",
          prompt: "Does the table change the source data?",
          points: 1,
          config: {
            type: "mcq",
            multiple: false,
            choices: [
              { id: "x", label: "Yes" },
              { id: "y", label: "No" },
            ],
          },
        },
      ],
    };
    const source = {
      ...dataSource,
      getCourse: async () => course,
      getLesson: async () => lesson,
      listQuestions: async () => [],
      listSubmissions: async () => ({ submissions: [], bestScorePercent: 0, attemptCount: 0 }),
      saveProgress: async (input: { lessonId: string; completed: boolean }) => {
        calls.saves.push({ lessonId: input.lessonId, completed: input.completed });
        return { completed: input.completed, completedLessons: 2, progressPercent: 50 };
      },
      getTest: async () => test,
      submitTest: async (testId: string, answers: Record<string, unknown>) => {
        calls.submits.push({ testId, answers });
        if (submitFailures > 0) {
          submitFailures -= 1;
          throw new Error("network down");
        }
        return {
          // The server counts the skipped kind as 0: 1 of 3 questions.
          submission: { id: "sub-1", scorePercent: 33, passed: true, durationMs: 1000 },
          results: [],
        };
      },
      ...(options.feedback === false
        ? { getAnswerFeedback: undefined }
        : {
            getAnswerFeedback: async (
              testId: string,
              questionId: string,
              answer: unknown,
            ) => {
              calls.feedback.push({ testId, questionId, answer });
              if (feedbackFailures > 0) {
                feedbackFailures -= 1;
                throw new Error("network down");
              }
              return questionId === "q1"
                ? {
                    correct: false,
                    explanation: "Excel counts when a column holds text.",
                    correctAnswer: { type: "mcq", selectedIds: ["b"] },
                  }
                : { correct: true, explanation: "" };
            },
          }),
    } as unknown as CourseDataSource;
    const tick = () =>
      React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    await React.act(async () =>
      root.render(
        <PanelCourse
          dataSource={source}
          initialCourse={course}
          itemId="l2"
          onItemChange={(id) => calls.navigated.push(id)}
          locale="en"
        />,
      ),
    );
    await tick();
    const $ = <T extends Element = HTMLElement>(selector: string) =>
      container.querySelector<T & Element>(selector) as T | null;
    const click = async (element: Element | null | undefined) => {
      assert.ok(element);
      await React.act(async () => (element as HTMLElement).click());
      await tick();
    };
    const choose = async (label: string) => {
      const row = [...container.querySelectorAll("label")].find(
        (entry) => entry.textContent?.includes(label),
      );
      await click(row?.querySelector("input"));
    };
    /** Opens the check from the card and waits for the runner chunk and the test. */
    const start = async (selector = "[data-lesson-check-start]") => {
      await click($(selector));
      for (let i = 0; i < 20 && $("[data-lesson-check-progress]") == null; i += 1) await tick();
      assert.ok($("[data-lesson-check-progress]"), "the runner loaded");
    };
    /** Plays the lesson video to its end (the lesson completes during this view). */
    const finishVideo = async () => {
      const video = container.querySelector("video")!;
      Object.defineProperty(video, "currentTime", { value: 100, configurable: true });
      Object.defineProperty(video, "duration", { value: 100, configurable: true });
      await React.act(async () => void video.dispatchEvent(new dom.window.Event("ended")));
      await tick();
    };
    const unmount = async () => {
      await React.act(async () => root.unmount());
    };
    return { container, calls, $, click, choose, start, finishVideo, unmount };
  }

  it("shows the card under the content, and no bar offer when the lesson was completed before", async () => {
    const view = await mountCheck();
    try {
      const card = view.$("[data-lesson-check-card]")!;
      assert.match(card.textContent ?? "", /Lesson check/);
      assert.match(card.textContent ?? "", /Optional · 3 questions · about 1 min/);
      assert.match(view.$("[data-lesson-check-start]")?.textContent ?? "", /Start the check/);
      assert.equal(view.$("[data-course-check-offer]"), null, "a revisit gets no offer");
      assert.ok(view.$("[data-course-next]"));
    } finally {
      await view.unmount();
    }
  });

  it("offers the check above Prev / Next once the video completes the lesson in this view", async () => {
    const view = await mountCheck({ completed: false, video: true });
    try {
      assert.equal(view.$("[data-course-check-offer]"), null);
      await view.finishVideo();
      assert.deepEqual(view.calls.saves.at(-1), { lessonId: "l2", completed: true });
      assert.ok(view.$("[data-course-check-offer]"), "the bar offers the check");
      assert.equal(
        view.$("[data-course-check-start]")?.textContent,
        "Check yourself · 3 questions · about 1 min",
      );
      // The navigation stays reachable next to the offer.
      const nav = view.$('[data-lesson-navigation="bar"]')!;
      assert.ok(nav.querySelector("[data-course-check-offer]"));
      const next = nav.querySelector<HTMLButtonElement>("[data-course-next]")!;
      assert.equal(next.disabled, false);
      assert.ok([...nav.querySelectorAll("button")].some((b) => /Previous/.test(b.textContent ?? "")));

      // "Pomiń" only dismisses the offer; focus lands on the next item.
      await view.click(view.$("[data-course-check-skip]"));
      assert.equal(view.$("[data-course-check-offer]"), null);
      assert.equal(dom.window.document.activeElement, view.$("[data-course-next]"));
      assert.deepEqual(view.calls.navigated, []);
    } finally {
      await view.unmount();
    }
  });

  it("moves focus to the card after Pomiń on the last lesson", async () => {
    const view = await mountCheck({ completed: false, video: true, last: true });
    try {
      await view.finishVideo();
      assert.ok(view.$("[data-course-check-offer]"));
      await view.click(view.$("[data-course-check-skip]"));
      assert.equal(view.$<HTMLButtonElement>("[data-course-next]")?.disabled, true);
      assert.equal(dom.window.document.activeElement, view.$("[data-lesson-check-start]"));
    } finally {
      await view.unmount();
    }
  });

  it("completes an incomplete lesson with a check and moves on in one click", async () => {
    const view = await mountCheck({ completed: false });
    try {
      assert.ok(view.$("[data-lesson-check-card]"));
      assert.equal(view.$("[data-course-check-offer]"), null);
      await view.click(view.$("[data-course-complete]"));
      assert.deepEqual(view.calls.saves, [{ lessonId: "l2", completed: true }]);
      assert.deepEqual(view.calls.navigated, ["l3"]);
    } finally {
      await view.unmount();
    }
  });

  it("runs one question per screen, skips an unknown kind and stores one attempt", async () => {
    const view = await mountCheck();
    try {
      await view.start();
      const runner = view.$("[data-lesson-check-runner]")!;
      assert.equal(runner.getAttribute("aria-label"), "Lesson check");
      assert.equal(view.$('[data-lesson-navigation="bar"]'), null);
      assert.equal(view.$("[data-lesson-check-progress]")?.textContent, "1 of 2");
      const bar = () => view.$("[data-lesson-check-progressbar]")!;
      assert.equal(bar().getAttribute("aria-valuenow"), "0");
      assert.equal(bar().getAttribute("aria-valuetext"), "0 of 2");
      const grade = () => view.$<HTMLButtonElement>("[data-lesson-check-grade]")!;
      assert.equal(grade().disabled, true, "Check waits for an answer");

      await view.choose("Refresh the table");
      assert.equal(grade().disabled, false);
      await view.click(grade());
      assert.deepEqual(view.calls.feedback, [
        { testId: "c1", questionId: "q1", answer: { type: "mcq", selectedIds: ["a"] } },
      ]);
      assert.equal(bar().getAttribute("aria-valuenow"), "1");
      assert.equal(bar().getAttribute("aria-valuetext"), "1 of 2");
      const verdict = view.$("[data-lesson-check-verdict]")!;
      assert.equal(verdict.getAttribute("data-lesson-check-verdict"), "wrong");
      assert.match(verdict.textContent ?? "", /Not this time/);
      assert.match(verdict.textContent ?? "", /Correct answer: Value field settings → Sum/);
      assert.match(
        view.$("[data-lesson-check-why]")?.textContent ?? "",
        /^Why: Excel counts when a column holds text\.$/,
      );
      // Icon plus text, never colour alone: every mark has a text alternative.
      const icon = verdict.querySelector('[role="img"]')!;
      assert.equal(icon.getAttribute("aria-label"), "wrong");
      const marks = [...view.container.querySelectorAll("label[data-mark]")].map((row) => [
        row.getAttribute("data-mark"),
        row.querySelector('[role="img"]')?.getAttribute("aria-label"),
      ]);
      assert.deepEqual(marks, [
        ["wrong", "wrong"],
        ["right", "correct"],
      ]);
      assert.match(view.$('[role="status"].sr-only')?.textContent ?? "", /Not this time/);
      const continueButton = view.$("[data-lesson-check-continue]")!;
      assert.equal(dom.window.document.activeElement, continueButton);

      await view.click(continueButton);
      assert.equal(view.$("[data-lesson-check-progress]")?.textContent, "2 of 2");
      assert.match(view.$("[data-lesson-check-runner] [data-question-id] h2")?.textContent ?? "", /2 of 2\. Does the table change the source data\?/);
      await view.choose("No");
      await view.click(view.$("[data-lesson-check-grade]"));
      const right = view.$("[data-lesson-check-verdict]")!;
      assert.equal(right.getAttribute("data-lesson-check-verdict"), "correct");
      assert.match(right.textContent ?? "", /Correct!/);
      assert.equal(right.querySelector('[role="img"]')?.getAttribute("aria-label"), "correct");
      assert.equal(view.$("[data-lesson-check-why]"), null, "no empty Why line");

      await view.click(view.$("[data-lesson-check-continue]"));
      const summary = view.$("[data-lesson-check-summary]")!;
      assert.equal(summary.querySelector("h2")?.textContent, "Your result");
      // Two named numbers: the right answers and the stored points score.
      assert.equal(summary.querySelector("[data-lesson-check-correct]")?.textContent, "1 of 2");
      assert.deepEqual(
        [...summary.querySelectorAll("li [role=img]")].map((i) => i.getAttribute("aria-label")),
        ["wrong", "correct"],
      );
      // One SubmitTest for the attempt, with exactly the graded answers and
      // none for the unknown kind.
      assert.equal(view.calls.submits.length, 1);
      assert.deepEqual(view.calls.submits[0]!.answers, {
        q1: view.calls.feedback[0]!.answer,
        q3: view.calls.feedback[1]!.answer,
      });
      assert.equal(view.calls.feedback.length, 2);
      // The stored percent, the same number the card shows afterwards.
      assert.equal(view.$("[data-lesson-check-percent]")?.textContent, "33%");
      const next = view.$<HTMLButtonElement>("[data-lesson-check-next]")!;
      assert.equal(next.disabled, false);
      assert.match(next.textContent ?? "", /Next lesson: Lesson l3/);

      // Back on the lesson: the card shows the latest attempt, counts the
      // questions this player shows, and takes the focus back.
      await view.click(view.$("[data-lesson-check-close]"));
      const start = view.$("[data-lesson-check-start]")!;
      assert.match(view.$("[data-lesson-check-latest]")?.textContent ?? "", /Latest attempt: 33%/);
      assert.match(view.$("[data-lesson-check-card]")?.textContent ?? "", /2 questions/);
      assert.match(start.textContent ?? "", /Retake the check/);
      assert.equal(dom.window.document.activeElement, start);
      assert.equal(view.$("[data-course-check-offer]"), null, "no offer after an attempt");
    } finally {
      await view.unmount();
    }
  });

  it("returns the focus to the card's start button when the check is closed early", async () => {
    const view = await mountCheck({ title: "  " });
    try {
      await view.start();
      assert.equal(
        view.$("[data-lesson-check-runner]")?.getAttribute("aria-label"),
        "Lesson check",
        "a check without a title is still named",
      );
      await view.click(view.$("[data-lesson-check-close]"));
      assert.equal(view.$("[data-lesson-check-runner]"), null);
      assert.equal(dom.window.document.activeElement, view.$("[data-lesson-check-start]"));
    } finally {
      await view.unmount();
    }
  });

  it("shows a grading failure as an alert and grades again on retry", async () => {
    const view = await mountCheck({ failFeedback: 1 });
    try {
      await view.start();
      await view.choose("Refresh the table");
      await view.click(view.$("[data-lesson-check-grade]"));
      const alert = view.$("[data-lesson-check-grade-bar] [role=alert]");
      assert.ok(alert, "the failure is announced");
      assert.equal(view.$("[data-lesson-check-verdict]"), null);
      const grade = view.$<HTMLButtonElement>("[data-lesson-check-grade]")!;
      assert.equal(grade.disabled, false, "the learner can try again");
      await view.click(grade);
      assert.equal(view.calls.feedback.length, 2);
      assert.ok(view.$("[data-lesson-check-verdict]"));
      assert.equal(view.$("[data-lesson-check-grade-bar] [role=alert]"), null);
    } finally {
      await view.unmount();
    }
  });

  it("keeps Next disabled while the attempt is not stored, and Retry submits it again", async () => {
    const view = await mountCheck({ failSubmit: 1 });
    try {
      await view.start();
      for (const label of ["Refresh the table", "No"]) {
        await view.choose(label);
        await view.click(view.$("[data-lesson-check-grade]"));
        await view.click(view.$("[data-lesson-check-continue]"));
      }
      assert.equal(view.calls.submits.length, 1);
      assert.ok(view.$("[data-lesson-check-save-error][role=alert]"));
      assert.equal(view.$<HTMLButtonElement>("[data-lesson-check-next]")?.disabled, true);
      await view.click(view.$("[data-lesson-check-save-retry]"));
      assert.equal(view.calls.submits.length, 2);
      assert.deepEqual(view.calls.submits[1]!.answers, view.calls.submits[0]!.answers);
      assert.equal(view.$("[data-lesson-check-save-error]"), null);
      assert.equal(view.$<HTMLButtonElement>("[data-lesson-check-next]")?.disabled, false);
    } finally {
      await view.unmount();
    }
  });

  it("starts a new attempt from the first question with Powtórz sprawdzian", async () => {
    const view = await mountCheck({ attemptCount: 1, latest: 100 });
    try {
      assert.equal(view.$("[data-course-check-offer]"), null);
      await view.start();
      for (const label of ["Value field", "No"]) {
        await view.choose(label);
        await view.click(view.$("[data-lesson-check-grade]"));
        await view.click(view.$("[data-lesson-check-continue]"));
      }
      await view.click(view.$("[data-lesson-check-retake]"));
      assert.equal(view.$("[data-lesson-check-progress]")?.textContent, "1 of 2");
      assert.equal(view.$("label[data-selected]"), null, "answers start empty");
      assert.equal(view.calls.submits.length, 1);
    } finally {
      await view.unmount();
    }
  });

  it("shows no check when the data source cannot grade single answers", async () => {
    const view = await mountCheck({ feedback: false });
    try {
      assert.equal(view.$("[data-lesson-check-card]"), null);
      assert.equal(view.$("[data-course-check-offer]"), null);
      assert.ok(view.$("[data-course-next]"));
    } finally {
      await view.unmount();
    }
  });
});

describe("questions inside the lesson", () => {
  type Calls = {
    feedback: string[];
    submits: Array<Record<string, unknown>>;
    saves: Array<{ completed: boolean }>;
    navigated: string[];
  };

  const mcq = (id: string, prompt: string, labels: [string, string]) => ({
    id,
    prompt,
    points: 1,
    config: {
      type: "mcq",
      multiple: false,
      choices: [
        { id: `${id}a`, label: labels[0] },
        { id: `${id}b`, label: labels[1] },
      ],
    },
  });

  async function mountInline(
    options: {
      /** q2 is not placed: it stays in the end card. */
      endItem?: boolean;
      /** The server sent no body (an old server or a player that ignores placement). */
      noBody?: boolean;
      video?: boolean;
      videoQuestion?: boolean;
      completed?: boolean;
      store?: import("./answer-store.ts").AnswerStore | null;
      rateLimitOnce?: boolean;
      locale?: string;
      /** `PanelCourse.accessId`: the learner the stored answers belong to. */
      accessId?: string;
      /** Attempts the server counted before this view. */
      attemptCount?: number;
      /** Holds `getTest` until the promise resolves. */
      testGate?: Promise<void>;
      /** Holds `submitTest` until the promise resolves. */
      submitGate?: Promise<void>;
      /** Replaces the lesson body. */
      body?: unknown[];
    } = {},
  ) {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    const calls: Calls = { feedback: [], submits: [], saves: [], navigated: [] };
    const course = sampleCourse({ resumeItemId: "l2" });
    course.sections[1].items[0].locked = false;
    let rateLimited = options.rateLimitOnce ?? false;
    const questions = [
      mcq("q1", "Source data changed: what happens to the table?", ["Changes at once", "After Refresh"]),
      ...(options.endItem === false ? [] : [mcq("q2", "Which area sums the amounts?", ["Values", "Rows"])]),
      mcq("q3", "Where do you drag the grouped date?", ["Rows", "Columns"]),
      // A kind added after this player, placed in the text: no card, no answer.
      { id: "q4", prompt: "Explain", points: 1, config: { type: "voice_note" } },
    ];
    const lesson: Lesson = {
      id: "l2",
      sectionId: "m1",
      title: "Pivot tables",
      description: "",
      contentHtml: "<p>Intro paragraph.</p><p>Refresh paragraph.</p><p>Grouping paragraph.</p>",
      attachments: [],
      completed: options.completed ?? false,
      positionSeconds: 0,
      myRating: 0,
      averageRating: 0,
      ratingCount: 0,
      prev: { id: "l1", kind: "lesson" },
      next: { id: "l3", kind: "lesson" },
      ...(options.video
        ? { video: { hlsUrl: "https://stream.test/l2.m3u8", durationSeconds: 100 } }
        : {}),
      check: {
        testId: "c1",
        title: "Lesson check",
        questionCount: questions.length,
        attemptCount: options.attemptCount ?? 0,
        inlineCount: 2,
      },
      body: options.noBody
        ? []
        : options.body
          ? (options.body as Lesson["body"])
          : ([
            { kind: "html", html: "<p>Intro paragraph.</p><p>Refresh paragraph.</p>" },
            { kind: "question", questionId: options.videoQuestion ? "q4" : "q1" },
            // A segment kind added after this player.
            { kind: "image", url: "https://example.com/x.png" },
            { kind: "html", html: "<p>Grouping paragraph.</p><script>alert(1)</script>" },
            { kind: "question", questionId: "q3" },
            { kind: "question", questionId: "q4" },
            { kind: "html", html: "<p>Summary paragraph.</p>" },
          ] as unknown as Lesson["body"]),
      videoQuestionIds: options.videoQuestion ? ["q1"] : [],
    };
    const test = {
      id: "c1",
      title: "Lesson check",
      description: "",
      gating: false,
      passThresholdPercent: 0,
      attemptsAllowed: 0,
      attemptCount: 0,
      bestScorePercent: 0,
      passed: false,
      questions,
    };
    const { CourseError } = await import("./types.ts");
    const source = {
      ...dataSource,
      getCourse: async () => course,
      getLesson: async () => lesson,
      listQuestions: async () => [],
      getTest: async () => {
        await options.testGate;
        return test;
      },
      saveProgress: async (input: { completed: boolean }) => {
        calls.saves.push({ completed: input.completed });
        return { completed: true, completedLessons: 2, progressPercent: 50 };
      },
      submitTest: async (_testId: string, answers: Record<string, unknown>) => {
        calls.submits.push(answers);
        await options.submitGate;
        return {
          submission: { id: "sub-1", scorePercent: 50, passed: true, durationMs: 1 },
          results: [],
        };
      },
      getAnswerFeedback: async (_testId: string, questionId: string) => {
        calls.feedback.push(questionId);
        if (rateLimited) {
          rateLimited = false;
          throw new CourseError("rate_limited");
        }
        return questionId === "q1"
          ? {
              correct: false,
              explanation: "Changes show after a refresh.",
              correctAnswer: { type: "mcq", selectedIds: ["q1b"] },
            }
          : { correct: true, explanation: "" };
      },
    } as unknown as CourseDataSource;
    const tick = () =>
      React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    await React.act(async () =>
      root.render(
        <PanelCourse
          dataSource={source}
          initialCourse={course}
          itemId="l2"
          onItemChange={(id) => calls.navigated.push(id)}
          locale={options.locale ?? "en"}
          {...(options.accessId ? { accessId: options.accessId } : {})}
          {...(options.store === undefined ? {} : { answerStore: options.store ?? undefined })}
        />,
      ),
    );
    for (let i = 0; i < 5; i += 1) await tick();
    const $ = <T extends Element = HTMLElement>(selector: string) =>
      container.querySelector(selector) as T | null;
    const click = async (element: Element | null | undefined) => {
      assert.ok(element);
      await React.act(async () => (element as HTMLElement).click());
      await tick();
      await tick();
    };
    const card = (id: string) => $(`[data-inline-question="${id}"]`);
    /** Picks a choice in an inline card and presses "Check". */
    const answer = async (id: string, label: string) => {
      const row = [...card(id)!.querySelectorAll("label")].find((entry) =>
        entry.textContent?.includes(label),
      );
      await click(row?.querySelector("input"));
      await click(card(id)!.querySelector("[data-inline-grade]"));
    };
    const unmount = async () => {
      await React.act(async () => root.unmount());
    };
    return { container, calls, $, click, card, answer, unmount };
  }

  it("renders the body in order with the cards between the pieces, skipping what it cannot show", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline();
    try {
      const body = view.$("[data-lesson-body]")!;
      const order = [...body.children].map((child) =>
        child.hasAttribute("data-inline-question")
          ? `card:${child.getAttribute("data-inline-question")}`
          : (child.textContent ?? "").trim(),
      );
      assert.deepEqual(order, [
        "Intro paragraph.Refresh paragraph.",
        "card:q1",
        "Grouping paragraph.",
        "card:q3",
        "Summary paragraph.",
      ]);
      // Defence in depth: every piece goes through the client sanitizer too.
      assert.equal(body.querySelector("script"), null);
      const first = view.card("q1")!;
      // The prompt is the card's heading and names the card and its answers.
      const prompt = first.querySelector("h3")!;
      assert.equal(first.getAttribute("aria-labelledby"), prompt.id);
      assert.equal(prompt.textContent, "Source data changed: what happens to the table?");
      assert.match(first.querySelector(".sr-only")?.textContent ?? "", /^Check yourself, question 1 of 2 in this lesson$/);
      const group = first.querySelector("fieldset")!;
      const [named, hint] = (group.getAttribute("aria-labelledby") ?? "").split(" ");
      assert.equal(named, prompt.id);
      assert.equal(dom.window.document.getElementById(hint!)?.tagName, "LEGEND");
      assert.equal(view.card("q2"), null, "an unplaced question stays at the end");
      assert.equal(
        view.$<HTMLButtonElement>("[data-inline-question=q1] [data-inline-grade]")!.disabled,
        true,
        "Check waits for an answer",
      );
      // The end card shows only the unplaced question.
      assert.match(view.$("[data-lesson-check-card]")?.textContent ?? "", /1 question · about 1 min/);
    } finally {
      await view.unmount();
    }
  });

  it("answers in place once, with A's verdict, and keeps the text below readable", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline();
    try {
      await view.answer("q1", "Changes at once");
      const card = view.card("q1")!;
      assert.equal(card.getAttribute("data-inline-state"), "wrong");
      const verdict = card.querySelector("[data-inline-verdict]")!;
      assert.match(verdict.textContent ?? "", /Not this time/);
      assert.match(verdict.textContent ?? "", /Correct answer: After Refresh/);
      assert.match(card.querySelector("[data-inline-why]")?.textContent ?? "", /Changes show after a refresh\./);
      assert.equal(verdict.querySelector('[role="img"]')?.getAttribute("aria-label"), "wrong");
      // The rows say whose answer is whose: the pick, and the right one.
      const rows = [...card.querySelectorAll("label")];
      assert.match(rows.find((r) => r.getAttribute("data-mark") === "wrong")?.textContent ?? "", /Your choice$/);
      assert.match(rows.find((r) => r.getAttribute("data-mark") === "right")?.textContent ?? "", /Correct answer$/);
      assert.match(card.querySelector("legend")?.className ?? "", /\bsr-only\b/, "the instruction is for screen readers once marked");
      // The verdict carries the colour; the card stays a lesson surface.
      assert.doesNotMatch(card.className, /bg-red-50/);
      assert.match(verdict.className, /bg-red-50/);
      // No retry inside the lesson: the inputs are locked and "Check" is gone.
      assert.equal(card.querySelector("[data-inline-grade]"), null);
      assert.ok([...card.querySelectorAll("input")].every((input) => input.matches(":disabled")));
      assert.equal(dom.window.document.activeElement, verdict);
      assert.ok(card.querySelector("[data-inline-read-on]"), "Read on leads to the text below");
      assert.deepEqual(view.calls.feedback, ["q1"]);
    } finally {
      await view.unmount();
    }
  });

  it("asks for the questions in the bar of a text lesson, with plural forms, and Pomiń pytania completes it", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({ locale: "pl" });
    try {
      const prompt = () => view.$("[data-course-answer-prompt]");
      assert.equal(prompt()?.textContent, "Odpowiedz na 2 pytania");
      assert.equal(view.$("[data-course-complete]"), null, "the bar offers the questions instead");
      await view.click(prompt());
      assert.equal(
        dom.window.document.activeElement,
        view.card("q1")!.querySelector("input"),
        "the first unanswered card takes the focus",
      );
      await view.answer("q1", "Changes at once");
      assert.equal(prompt()?.textContent, "Odpowiedz na 1 pytanie");
      await view.click(view.$("[data-course-skip-questions]"));
      assert.deepEqual(view.calls.saves, [{ completed: true }]);
      assert.deepEqual(view.calls.navigated, ["l3"]);
      assert.equal(view.calls.submits.length, 0, "skipping stores no attempt");
    } finally {
      await view.unmount();
    }
  });

  it("keeps the bar from covering a card's Check button", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline();
    try {
      const article = view.$("[data-lesson-id]")!;
      assert.match(article.getAttribute("style") ?? "", /--lesson-bar:/, "the bar's height is measured");
      assert.match(article.className, /pb-\[calc\(var\(--lesson-bar/);
      const card = view.card("q1")!;
      assert.match(card.className, /\[&_button\]:scroll-mb-\[calc\(var\(--lesson-bar/);
      assert.match(card.className, /\bscroll-mb-\[calc\(var\(--lesson-bar/);
    } finally {
      await view.unmount();
    }
  });

  it("completes the lesson once with the last inline answer, right or wrong", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline();
    try {
      await view.answer("q1", "Changes at once");
      assert.deepEqual(view.calls.saves, []);
      await view.answer("q3", "Columns");
      assert.deepEqual(view.calls.saves, [{ completed: true }]);
      assert.deepEqual(view.calls.navigated, [], "completing does not leave the lesson");
      assert.ok(view.$("[data-course-next]"), "the bar moves on to the next item");
      assert.match(view.$("[data-course-completed]")?.textContent ?? "", /2 of 2 answered/);
      // The end card still has its question: no attempt yet.
      assert.equal(view.calls.submits.length, 0);
    } finally {
      await view.unmount();
    }
  });

  it("completes a lesson with video and text the same way, and the bar offers the jump and the skip", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({ video: true, videoQuestion: true });
    try {
      // q1 is right after the video, before the tabs.
      const videoCards = view.$("[data-lesson-video-questions]")!;
      assert.ok(videoCards.querySelector('[data-inline-question="q1"]'));
      assert.ok(
        videoCards.compareDocumentPosition(view.$('[role="tablist"]')!) &
          dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
      );
      // While questions remain, moving on says what it skips (and completes the lesson the same way).
      assert.equal(view.$("[data-course-complete]"), null);
      assert.match(view.$("[data-course-skip-questions]")?.textContent ?? "", /Skip the questions and continue/);
      assert.equal(view.$("[data-course-answer-prompt]")?.textContent, "Answer 2 questions");
      await view.answer("q1", "Changes at once");
      await view.answer("q3", "Columns");
      assert.deepEqual(view.calls.saves, [{ completed: true }]);
    } finally {
      await view.unmount();
    }
  });

  it("stores one attempt with the full answer set right after the last inline answer when the end card is empty", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({ endItem: false });
    try {
      assert.equal(view.$("[data-lesson-check-card]"), null, "nothing left for the end card yet");
      await view.answer("q1", "Changes at once");
      assert.equal(view.calls.submits.length, 0, "never a partial set");
      await view.answer("q3", "Columns");
      assert.equal(view.calls.submits.length, 1);
      assert.deepEqual(view.calls.submits[0], {
        q1: { type: "mcq", selectedIds: ["q1a"] },
        q3: { type: "mcq", selectedIds: ["q3b"] },
      });
      const summary = view.$("[data-lesson-check-card]")!;
      assert.match(view.$("[data-lesson-check-score]")?.textContent ?? "", /^1 of 2 correct$/);
      assert.match(summary.querySelector("h3")?.textContent ?? "", /2 questions$/);
      assert.match(view.$("[data-lesson-check-latest]")?.textContent ?? "", /^Latest attempt: 50%$/);
      assert.match(view.$("[data-lesson-check-start]")?.textContent ?? "", /Retake the check/);
      assert.equal(dom.window.sessionStorage.length, 0, "stored answers are cleared after the attempt");
    } finally {
      await view.unmount();
    }
  });

  it("sends the inline answers together with the end card's in one SubmitTest", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline();
    try {
      await view.answer("q1", "Changes at once");
      await view.answer("q3", "Columns");
      await view.click(view.$("[data-lesson-check-start]"));
      for (let i = 0; i < 20 && view.$("[data-lesson-check-progress]") == null; i += 1) {
        await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      }
      assert.equal(view.$("[data-lesson-check-progress]")?.textContent, "1 of 1", "only the unplaced question");
      const row = [...view.container.querySelectorAll("label")].find((l) => l.textContent?.includes("Values"));
      await view.click(row?.querySelector("input"));
      await view.click(view.$("[data-lesson-check-grade]"));
      await view.click(view.$("[data-lesson-check-continue]"));
      assert.equal(view.calls.submits.length, 1);
      assert.deepEqual(view.calls.submits[0], {
        q1: { type: "mcq", selectedIds: ["q1a"] },
        q2: { type: "mcq", selectedIds: ["q2a"] },
        q3: { type: "mcq", selectedIds: ["q3b"] },
      });
      assert.equal(
        view.$("[data-lesson-check-summary] [data-lesson-check-correct]")?.textContent,
        "2 of 3",
        "the summary covers the inline answers too",
      );
    } finally {
      await view.unmount();
    }
  });

  it("degrades to the end card when the lesson places nothing", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({ noBody: true });
    try {
      assert.equal(view.$("[data-inline-question]"), null);
      assert.equal(view.$("[data-lesson-body]"), null);
      assert.match(view.$(".bitsnap-course-html")?.textContent ?? "", /Grouping paragraph\./, "content_html renders as before");
      assert.match(view.$("[data-lesson-check-card]")?.textContent ?? "", /4 questions/);
      assert.ok(view.$("[data-course-complete]"), "no question prompt in the bar");
    } finally {
      await view.unmount();
    }
  });

  it("brings the answers back after a reload from sessionStorage", async () => {
    dom.window.sessionStorage.clear();
    const first = await mountInline();
    await first.answer("q1", "Changes at once");
    assert.equal(dom.window.sessionStorage.length, 1);
    assert.match(dom.window.sessionStorage.key(0) ?? "", /^bitsnap-course-check::c1:/);
    await first.unmount();

    const second = await mountInline();
    try {
      assert.equal(second.card("q1")?.getAttribute("data-inline-state"), "wrong");
      assert.match(second.card("q1")?.textContent ?? "", /Not this time/);
      assert.deepEqual(second.calls.feedback, [], "a restored answer is not graded again");
      assert.equal(second.$("[data-course-answer-prompt]")?.textContent, "Answer 1 question");
      assert.deepEqual(second.calls.saves, [], "a restored answer triggers nothing");
    } finally {
      await second.unmount();
    }
  });

  it("works when the answer store throws", async () => {
    const broken = {
      get: () => {
        throw new Error("SecurityError");
      },
      set: () => {
        throw new Error("QuotaExceededError");
      },
      clear: () => {
        throw new Error("SecurityError");
      },
    };
    const view = await mountInline({ store: broken, endItem: false });
    try {
      await view.answer("q1", "Changes at once");
      await view.answer("q3", "Columns");
      assert.equal(view.card("q3")?.getAttribute("data-inline-state"), "correct");
      assert.deepEqual(view.calls.saves, [{ completed: true }]);
      assert.equal(view.calls.submits.length, 1);
    } finally {
      await view.unmount();
    }
  });

  it("shows a calm retry message when answers are rate limited", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({ rateLimitOnce: true });
    try {
      await view.answer("q1", "After Refresh");
      const alert = view.card("q1")!.querySelector("[data-inline-error][role=alert]");
      assert.equal(alert?.textContent, "Too many answers in a short time. Wait a moment and try again.");
      const retry = view.card("q1")!.querySelector<HTMLButtonElement>("[data-inline-grade]")!;
      assert.equal(retry.textContent, "Try again");
      assert.equal(retry.disabled, false);
      await view.click(retry);
      assert.deepEqual(view.calls.feedback, ["q1", "q1"]);
      assert.ok(view.card("q1")!.querySelector("[data-inline-verdict]"));
    } finally {
      await view.unmount();
    }
  });
  it("never runs the handlers of lesson HTML: img onerror and javascript: links are gone", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({
      body: [
        {
          kind: "html",
          html: '<p>Intro<img src="x" onerror="window.__pwned=1"><a href="javascript:window.__pwned=2">link</a><a href="https://example.com">ok</a></p>',
        },
        { kind: "question", questionId: "q1" },
        { kind: "html", html: '<p><svg><a href="javascript:alert(1)">x</a></svg></p>' },
      ],
    });
    try {
      const body = view.$("[data-lesson-body]")!;
      assert.equal(body.querySelector("[onerror]"), null);
      for (const link of body.querySelectorAll("a")) {
        assert.doesNotMatch(link.getAttribute("href") ?? "", /^\s*javascript:/i);
      }
      assert.equal(body.querySelector('a[href="https://example.com"]')?.getAttribute("rel"), "noopener noreferrer nofollow");
      assert.equal((dom.window as unknown as { __pwned?: number }).__pwned, undefined);
    } finally {
      await view.unmount();
    }
  });

  it("shows a question placed twice once, where it shows first", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline({
      video: true,
      videoQuestion: true,
      body: [
        { kind: "html", html: "<p>Intro paragraph.</p>" },
        { kind: "question", questionId: "q1" },
        { kind: "question", questionId: "q3" },
        { kind: "html", html: "<p>More.</p>" },
        { kind: "question", questionId: "q3" },
      ],
    });
    try {
      assert.equal(view.container.querySelectorAll('[data-inline-question="q1"]').length, 1);
      assert.ok(view.$('[data-lesson-video-questions] [data-inline-question="q1"]'), "the video placement comes first");
      assert.equal(view.container.querySelectorAll('[data-inline-question="q3"]').length, 1);
      const order = [...view.$("[data-lesson-body]")!.children].map((child) =>
        child.getAttribute("data-inline-question") ?? (child.textContent ?? "").trim(),
      );
      assert.deepEqual(order, ["Intro paragraph.", "q3", "More."]);
    } finally {
      await view.unmount();
    }
  });

  it("holds the place of each card while the check loads", async () => {
    dom.window.sessionStorage.clear();
    let release!: () => void;
    const view = await mountInline({ testGate: new Promise<void>((resolve) => (release = resolve)) });
    try {
      const slots = [...view.container.querySelectorAll("[data-inline-skeleton]")];
      assert.deepEqual(slots.map((slot) => slot.getAttribute("data-inline-skeleton")), ["q1", "q3", "q4"]);
      assert.ok(slots.every((slot) => slot.getAttribute("aria-hidden") === "true"));
      await React.act(async () => release());
      for (let i = 0; i < 3; i += 1) {
        await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      }
      assert.equal(view.$("[data-inline-skeleton]"), null);
      assert.ok(view.card("q1"));
      assert.equal(view.card("q4"), null, "a kind this build cannot show leaves no slot");
    } finally {
      await view.unmount();
    }
  });

  it("locks the cards left unanswered once the end card stored the attempt", async () => {
    dom.window.sessionStorage.clear();
    const view = await mountInline();
    try {
      await view.answer("q1", "Changes at once");
      await view.click(view.$("[data-lesson-check-start]"));
      for (let i = 0; i < 20 && view.$("[data-lesson-check-progress]") == null; i += 1) {
        await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      }
      const row = [...view.container.querySelectorAll("label")].find((l) => l.textContent?.includes("Values"));
      await view.click(row?.querySelector("input"));
      await view.click(view.$("[data-lesson-check-grade]"));
      await view.click(view.$("[data-lesson-check-continue]"));
      assert.equal(view.calls.submits.length, 1);
      assert.deepEqual(Object.keys(view.calls.submits[0]!).sort(), ["q1", "q2"]);
      await view.click(view.$("[data-lesson-check-close]") ?? view.$("[data-lesson-check-back]"));
      const open = view.card("q3")!;
      assert.equal(open.getAttribute("data-inline-state"), "locked");
      assert.equal(open.querySelector("[data-inline-grade]"), null);
      assert.match(open.querySelector("[data-inline-locked]")?.textContent ?? "", /already saved/);
      assert.ok([...open.querySelectorAll("input")].every((input) => input.matches(":disabled")));
      assert.equal(dom.window.sessionStorage.length, 0);
    } finally {
      await view.unmount();
    }
  });

  it("asks to save a full set restored after a reload, and never completes or submits by itself", async () => {
    dom.window.sessionStorage.clear();
    let failOnce!: (error: unknown) => void;
    const first = await mountInline({
      endItem: false,
      submitGate: new Promise<void>((_resolve, reject) => (failOnce = reject)),
    });
    await first.answer("q1", "Changes at once");
    await first.answer("q3", "Columns");
    assert.equal(first.$("[data-inline-attempt-status]")?.textContent, "Saving the result...");
    const { CourseError } = await import("./types.ts");
    await React.act(async () => failOnce(new CourseError("unavailable")));
    await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    // A failure is an alert of its own; the status region stays in place.
    assert.ok(first.$("[data-inline-attempt-error][role=alert]"));
    assert.equal(first.$("[data-inline-attempt-status]")?.getAttribute("role"), "status");
    assert.equal(first.$("[data-inline-attempt-retry]")?.textContent, "Try again");
    await first.unmount();

    const second = await mountInline({ endItem: false });
    try {
      assert.equal(second.card("q3")?.getAttribute("data-inline-state"), "correct", "the full set came back");
      assert.deepEqual(second.calls.saves, [], "restoring never completes the lesson");
      assert.equal(second.calls.submits.length, 0, "restoring never stores the attempt");
      assert.equal(second.$("[data-inline-attempt-status]")?.textContent, "Your result was not saved");
      assert.equal(second.$("[data-inline-attempt-error]"), null);
      const save = second.$("[data-inline-attempt-retry]")!;
      assert.equal(save.textContent, "Save the result");
      await second.click(save);
      assert.equal(second.calls.submits.length, 1);
      assert.deepEqual(second.calls.submits[0], {
        q1: { type: "mcq", selectedIds: ["q1a"] },
        q3: { type: "mcq", selectedIds: ["q3b"] },
      });
      assert.equal(second.$("[data-inline-attempt]"), null);
      assert.equal(dom.window.sessionStorage.length, 0);
    } finally {
      await second.unmount();
    }
  });

  it("clears the kept answers when the attempt is stored after the learner left the lesson", async () => {
    dom.window.sessionStorage.clear();
    let release!: () => void;
    const view = await mountInline({
      endItem: false,
      submitGate: new Promise<void>((resolve) => (release = resolve)),
    });
    await view.answer("q1", "Changes at once");
    await view.answer("q3", "Columns");
    assert.equal(view.calls.submits.length, 1);
    assert.equal(dom.window.sessionStorage.length, 1, "kept while the save is in flight");
    await view.unmount();
    await React.act(async () => release());
    await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.equal(dom.window.sessionStorage.length, 0, "the stored attempt spent the answers");

    const again = await mountInline({ endItem: false, attemptCount: 1 });
    try {
      assert.equal(again.card("q1")?.getAttribute("data-inline-state"), "open");
      assert.equal(again.$("[data-inline-attempt]"), null);
    } finally {
      await again.unmount();
    }
  });

  it("drops kept answers that an attempt counted since, with no save prompt", async () => {
    const values = new Map<string, unknown>();
    const store = {
      get: (key: string) => values.get(key) as never,
      set: (key: string, value: unknown) => void values.set(key, value),
      clear: (key: string) => void values.delete(key),
    };
    // The save of a full set never came back (the tab closed): the answers stay kept.
    const first = await mountInline({ endItem: false, store, submitGate: new Promise<void>(() => {}) });
    await first.answer("q1", "Changes at once");
    await first.answer("q3", "Columns");
    await first.unmount();
    assert.equal(values.size, 1);
    assert.equal((values.values().next().value as { attemptCount?: number }).attemptCount, 0);

    // The server stored that attempt: it counts 1 now.
    const again = await mountInline({ endItem: false, store, attemptCount: 1 });
    try {
      assert.equal(again.card("q1")?.getAttribute("data-inline-state"), "open");
      assert.equal(again.$("[data-inline-attempt]"), null, "no save prompt for a counted attempt");
      assert.equal(again.calls.submits.length, 0);
      assert.equal(values.size, 0, "the spent answers are cleared");
    } finally {
      await again.unmount();
    }
  });

  it("keeps the answers of one learner away from another in the same tab", async () => {
    dom.window.sessionStorage.clear();
    const first = await mountInline({ accessId: "access-a" });
    await first.answer("q1", "Changes at once");
    assert.match(dom.window.sessionStorage.key(0) ?? "", /^bitsnap-course-check:access-a:c1:/);
    await first.unmount();

    const other = await mountInline({ accessId: "access-b" });
    try {
      assert.equal(other.card("q1")?.getAttribute("data-inline-state"), "open");
    } finally {
      await other.unmount();
    }
    const same = await mountInline({ accessId: "access-a" });
    try {
      assert.equal(same.card("q1")?.getAttribute("data-inline-state"), "wrong");
    } finally {
      await same.unmount();
    }
  });
});

describe("course test results", () => {
  it("shows the seller's Why line under a graded question", async () => {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    const course = sampleCourse({ resumeItemId: "t1" });
    const source = {
      ...dataSource,
      getCourse: async () => course,
      listSubmissions: async () => ({ submissions: [], bestScorePercent: 0, attemptCount: 0 }),
      getTest: async () => ({
        id: "t1",
        title: "Test t1",
        description: "",
        gating: true,
        passThresholdPercent: 50,
        attemptsAllowed: 0,
        attemptCount: 0,
        bestScorePercent: 0,
        passed: false,
        questions: [
          {
            id: "q1",
            prompt: "Pick one",
            points: 1,
            config: { type: "mcq", multiple: false, choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
          },
          {
            id: "q2",
            prompt: "Pick another",
            points: 1,
            config: { type: "mcq", multiple: false, choices: [{ id: "c", label: "C" }, { id: "d", label: "D" }] },
          },
        ],
      }),
      submitTest: async () => ({
        submission: { id: "s1", scorePercent: 50, passed: true, durationMs: 1000 },
        results: [
          {
            questionId: "q1",
            correct: false,
            points: 0,
            correctAnswer: { type: "mcq", selectedIds: ["b"] },
            explanation: "B is the only one that counts.",
          },
          { questionId: "q2", correct: true, points: 1 },
        ],
      }),
    } as unknown as CourseDataSource;
    const tick = () =>
      React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    try {
      await React.act(async () =>
        root.render(<PanelCourse dataSource={source} initialCourse={course} itemId="t1" locale="en" />),
      );
      await tick();
      const radio = container.querySelector<HTMLInputElement>('[data-question-id="q1"] input')!;
      await React.act(async () => radio.click());
      const form = container.querySelector("form")!;
      await React.act(async () => void form.requestSubmit());
      await tick();
      const why = [...container.querySelectorAll("[data-test-why]")];
      assert.equal(why.length, 1, "only a question with an explanation shows one");
      assert.equal(why[0]!.textContent, "Why: B is the only one that counts.");
      assert.ok(why[0]!.closest('[data-question-id="q1"]'));
    } finally {
      await React.act(async () => root.unmount());
    }
  });
});

describe("lesson body from a server render", () => {
  it("hydrates the server's pieces without a mismatch, then sanitizes them in the browser", async () => {
    const { renderToString } = await import("react-dom/server");
    const { hydrateRoot } = await import("react-dom/client");
    const { LessonPane } = await import("./LessonPane.tsx");
    const { CourseViewProvider } = await import("./context.tsx");
    const { getCourseTexts } = await import("./texts.ts");
    const lesson: Lesson = {
      id: "l9",
      sectionId: "m1",
      title: "Server lesson",
      description: "",
      contentHtml: "",
      attachments: [],
      completed: false,
      positionSeconds: 0,
      myRating: 0,
      averageRating: 0,
      ratingCount: 0,
      // `style` passes the server but not the client sanitizer: it shows which one ran.
      body: [{ kind: "html", html: '<p style="color: red">Server piece.</p>' }],
      videoQuestionIds: [],
    };
    const value = { dataSource, texts: getCourseTexts(undefined, "en"), preview: false };
    const tree = () =>
      React.createElement(
        CourseViewProvider,
        { value },
        React.createElement(LessonPane, {
          lesson,
          courseType: "standard",
          autoplay: false,
          onAutoplayChange: () => {},
          startPlaying: false,
          onNavigate: () => {},
          onProgressSaved: () => {},
          onEnded: () => {},
          onUrlsExpired: () => {},
        }),
      );
    const html = renderToString(tree());
    assert.match(html, /<p style="color: red">Server piece\.<\/p>/, "the server renders its sanitized piece");

    const container = dom.window.document.createElement("div");
    container.innerHTML = html;
    dom.window.document.body.append(container);
    const errors: unknown[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      let root!: import("react-dom/client").Root;
      await React.act(async () => {
        root = hydrateRoot(container, tree(), { onRecoverableError: (error) => void errors.push(error) });
      });
      await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      assert.deepEqual(errors, [], "no hydration mismatch");
      const piece = container.querySelector("[data-lesson-segment] p")!;
      assert.equal(piece.textContent, "Server piece.");
      assert.equal(piece.getAttribute("style"), null, "the browser sanitized the piece after hydration");
      await React.act(async () => root.unmount());
    } finally {
      console.error = originalError;
      container.remove();
    }
  });
});
