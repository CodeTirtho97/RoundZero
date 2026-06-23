// Full-screen loading state (round starting / question generating).
interface InterviewRoomLoaderProps {
  message?: string;
}

export default function InterviewRoomLoader({ message = "Loading…" }: InterviewRoomLoaderProps) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-gray-300">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-gray-700 border-t-indigo-500" />
      <p className="text-sm">{message}</p>
    </div>
  );
}
