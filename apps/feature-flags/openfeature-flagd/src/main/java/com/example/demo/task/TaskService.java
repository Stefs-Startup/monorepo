package com.example.demo.task;

import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class TaskService {

    private static final Comparator<Task> PRIORITY_THEN_ID_COMPARATOR =
            Comparator.comparingInt((Task task) -> task.getPriority().rank())
                    .reversed()
                    .thenComparing(Task::getId, Comparator.nullsLast(Comparator.naturalOrder()));

    private final TaskRepository taskRepository;

    public TaskService(TaskRepository taskRepository) {
        this.taskRepository = taskRepository;
    }

    public List<TaskResponse> listTasks(Boolean completed) {
        return fetchTasks(completed).stream()
                .map(TaskResponse::from)
                .toList();
    }

    public List<TaskResponse> listTasksSortedByPriority(Boolean completed) {
        return fetchTasks(completed).stream()
                .sorted(PRIORITY_THEN_ID_COMPARATOR)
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
    public BulkCompleteResponse bulkCompletePendingTasks() {
        List<Task> pending = taskRepository.findByCompleted(false);
        pending.forEach(Task::markCompleted);
        long total = taskRepository.count();
        return new BulkCompleteResponse(pending.size(), total);
    }

    private List<Task> fetchTasks(Boolean completed) {
        return (completed == null)
                ? taskRepository.findAll()
                : taskRepository.findByCompleted(completed);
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

    private Task findTaskOrThrow(Long id) {
        return taskRepository.findById(id)
                .orElseThrow(() -> new TaskNotFoundException(id));
    }
}
