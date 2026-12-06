package com.example.demo.task;

import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class TaskService {

    private final TaskRepository taskRepository;

    public TaskService(TaskRepository taskRepository) {
        this.taskRepository = taskRepository;
    }

    public List<TaskResponse> listTasks(Boolean completed) {
        List<Task> tasks = (completed == null)
                ? taskRepository.findAll()
                : taskRepository.findByCompleted(completed);
        return tasks.stream()
                .map(TaskResponse::from)
                .toList();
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
