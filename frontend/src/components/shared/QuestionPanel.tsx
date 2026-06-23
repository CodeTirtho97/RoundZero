// Read-only problem statement: title, description, constraints, examples.
import type { QuestionView } from "../../lib/types";

export default function QuestionPanel({
  question,
  maxExamples = 3,
}: {
  question: QuestionView | null;
  maxExamples?: number;
}) {
  if (!question) {
    return (
      <div className="rounded-xl border border-black/10 bg-white p-5 text-sm text-gray-500 dark:border-white/10 dark:bg-white/[0.04]">
        No question assigned to this round.
      </div>
    );
  }
  return (
    <div className="min-h-0 overflow-auto rounded-xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-white/[0.04]">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{question.title}</h3>
      <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-gray-700 dark:text-gray-300">
        {question.description}
      </p>

      {question.constraints && (
        <>
          <h4 className="mt-7 text-[11px] font-semibold uppercase tracking-widest text-gray-500">Constraints</h4>
          <pre className="mt-2 whitespace-pre-wrap font-mono text-xs text-gray-600 dark:text-gray-400">
            {question.constraints}
          </pre>
        </>
      )}

      {question.examples?.slice(0, maxExamples).map((ex, i) => (
        <div
          key={i}
          className={`${i === 0 ? "mt-7" : "mt-4"} rounded-lg border border-black/5 bg-black/[0.03] p-3 dark:border-white/5 dark:bg-white/[0.03]`}
        >
          <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Example {i + 1}</div>
          <pre className="mt-1 whitespace-pre-wrap font-mono text-xs text-gray-700 dark:text-gray-200">
            Input: {ex.input}
          </pre>
          <pre className="whitespace-pre-wrap font-mono text-xs text-gray-700 dark:text-gray-200">
            Output: {ex.output}
          </pre>
          {ex.explanation && <p className="mt-1 text-xs text-gray-500">{ex.explanation}</p>}
        </div>
      ))}
    </div>
  );
}
