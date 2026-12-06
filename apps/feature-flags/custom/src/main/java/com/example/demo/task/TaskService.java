package com.example.demo.task;

import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class TaskService {

    private static final Comparator<Task> PRIORITY_DESC_THEN_ID_ASC = Comparator
            .comparingInt((Task task) -> priorityRank(task.getPriority()))
            .reversed()
            .thenComparing(Task::getId, Comparator.nullsLast(Comparator.naturalOrder()));

    private final TaskRepository taskRepository;

    public TaskService(TaskRepository taskRepository) {
        this.taskRepository = taskRepository;
    }

    public List<TaskResponse> listTasks(Boolean completed) {
        List<Task> tasks = fetchTasks(completed);
        return tasks.stream()
                .map(TaskResponse::from)
                .toList();
    }

    public List<TaskResponse> listTasksSortedByPriority(Boolean completed) {
        return fetchTasks(completed).stream()
                .sorted(PRIORITY_DESC_THEN_ID_ASC)
                .map(TaskResponse::from)
                .toList();
    }

    public TaskSummaryResponse getSummary() {
        long total = taskRepository.count();
        long completed = taskRepository.countByCompleted(true);
        long pending = total - completed;
        return new TaskSummaryResponse(total, completed, pending);
    }

    @Transactional
    public BulkCompleteResponse bulkComplete() {
        List<Task> pendingTasks = taskRepository.findByCompleted(false);
        for (Task task : pendingTasks) {
            task.markCompleted();
        }
        taskRepository.flush();
        int updatedCount = pendingTasks.size();
        TaskSummaryResponse summary = getSummary();
        return new BulkCompleteResponse(
                updatedCount,
                summary.total(),
                summary.completed(),
                summary.pending()
        );
    }

    public TaskResponse getTask(Long id) {
        return TaskResponse.from(findTaskOrThrow(id));
    }

    @Transactional
    public TaskResponse createTask(CreateTaskRequest request) {
        String normalizedDescription = request.description() == null || request.description().isBlank()
                ? null
                : request.description().trim();
        Task task = new Task(
                request.title().trim(),
                normalizedDescription,
                request.priority()
        );
        Task saved = taskRepository.save(task);
        return TaskResponse.from(saved);
    }

    @Transactional
    public TaskResponse completeTask(Long id) {
        Task task = findTaskOrThrow(id);
        task.markCompleted();
        return TaskResponse.from(task);
    }

    @Transactional
    public void deleteTask(Long id) {
        Task task = findTaskOrThrow(id);
        taskRepository.delete(task);
    }

    private List<Task> fetchTasks(Boolean completed) {
        return (completed == null)
                ? taskRepository.findAll()
                : taskRepository.findByCompleted(completed);
    }

    private static int priorityRank(TaskPriority priority) {
        return switch (priority) {
            case HIGH -> 3;
            case MEDIUM -> 2;
            case LOW -> 1;
        };
    }

    private Task findTaskOrThrow(Long id) {
        return taskRepository.findById(id)
                .orElseThrow(() -> new TaskNotFoundException(id));
    }
}
